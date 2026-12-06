import { NextResponse } from "next/server";
import { classifyFileRole, UNIDENTIFIED_ROLES } from "@/lib/ai/classify";
import { isAiConfigured, isTracingConfigured } from "@/lib/ai/client";
import { explainFile, explainFolder } from "@/lib/ai/explain";
import {
  checkTargetStaleness,
  fetchFileContentAtRef,
} from "@/lib/ai/github-read";
import { getAnalysisById, getAnalysisParseResult } from "@/lib/analyses/queries";
import { requireActiveOrganization } from "@/lib/auth/org";
import { foldDirectories } from "@/lib/graph/fold";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type ValidExplainRequest =
  | { analysisId: string; kind: "file"; path: string }
  | { analysisId: string; kind: "folder"; folderId: string };

function parseExplainRequest(raw: unknown): ValidExplainRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  if (
    typeof record.analysisId !== "string" ||
    record.analysisId.length === 0
  ) {
    return null;
  }

  if (record.kind === "file") {
    if (typeof record.path !== "string" || record.path.length === 0) {
      return null;
    }
    return {
      analysisId: record.analysisId,
      kind: "file",
      path: record.path,
    };
  }

  if (record.kind === "folder") {
    if (typeof record.folderId !== "string" || record.folderId.length === 0) {
      return null;
    }
    return {
      analysisId: record.analysisId,
      kind: "folder",
      folderId: record.folderId,
    };
  }

  return null;
}

export async function POST(request: Request) {
  try {
    const org = await requireActiveOrganization();
    if (!org.orgId) {
      return NextResponse.json(
        { error: "Select an organization before requesting explanations." },
        { status: 403 },
      );
    }

    if (!isAiConfigured()) {
      return NextResponse.json(
        {
          error:
            "GOOGLE_API_KEY is missing in .env.local. Add it to enable explanations.",
        },
        { status: 503 },
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 },
      );
    }

    const body = parseExplainRequest(rawBody);
    if (!body) {
      return NextResponse.json(
        {
          error:
            "Invalid request body. Provide analysisId and a valid file path or folderId.",
        },
        { status: 400 },
      );
    }

    const analysis = await getAnalysisById(body.analysisId);
    if (!analysis || analysis.status !== "completed" || !analysis.project) {
      return NextResponse.json(
        { error: "Completed analysis not found." },
        { status: 404 },
      );
    }

    const supabase = createServerSupabaseClient();
    const parseResult = await getAnalysisParseResult(analysis);
    const tracingConfigured = isTracingConfigured();

    if (body.kind === "file") {
      const targetPath = body.path;
      const file = parseResult.files.find((f) => f.path === targetPath);
      if (!file) {
        return NextResponse.json(
          { error: `File not found in analysis: ${targetPath}` },
          { status: 404 },
        );
      }

      const { data: fileRow, error: fileError } = await supabase
        .from("files")
        .select("id")
        .eq("analysis_id", body.analysisId)
        .eq("path", targetPath)
        .maybeSingle<{ id: string }>();

      if (fileError || !fileRow) {
        return NextResponse.json(
          { error: "File record not found." },
          { status: 404 },
        );
      }

      const imports = Array.from(
        new Set(
          parseResult.edges
            .filter((e) => e.from === targetPath)
            .map((e) => e.to),
        ),
      ).sort();
      const importedBy = Array.from(
        new Set(
          parseResult.edges
            .filter((e) => e.to === targetPath)
            .map((e) => e.from),
        ),
      ).sort();

      const ref = analysis.commitSha || analysis.project.defaultBranch || "main";
      let cachedContentPromise: Promise<string | null> | null = null;
      const loadContent = () => {
        if (!cachedContentPromise) {
          cachedContentPromise = fetchFileContentAtRef(
            analysis.project!.repoUrl,
            ref,
            targetPath,
          );
        }
        return cachedContentPromise;
      };

      let effectiveRole = file.role;
      let assignedRole: string | null = null;
      if (UNIDENTIFIED_ROLES.has(file.role)) {
        try {
          const classified = await classifyFileRole({
            supabase,
            organizationId: org.orgId,
            analysisId: body.analysisId,
            fileId: fileRow.id,
            filePath: targetPath,
            contentHash: file.contentHash,
            loadContent,
            imports,
            importedBy,
          });
          if (classified) {
            effectiveRole = classified.role;
            assignedRole = classified.role;
          }
        } catch {
          // Classifier failure must not abort file explanation; retain existing role.
        }
      }

      const [explanation, staleness] = await Promise.all([
        explainFile({
          supabase,
          organizationId: org.orgId,
          analysisId: body.analysisId,
          fileId: fileRow.id,
          filePath: targetPath,
          role: effectiveRole,
          contentHash: file.contentHash,
          loadContent,
          imports,
          importedBy,
        }),
        checkTargetStaleness({
          repoUrl: analysis.project.repoUrl,
          defaultBranch: analysis.project.defaultBranch,
          analysedCommitSha: analysis.commitSha,
          filePath: targetPath,
          storedContentHash: file.contentHash,
        }),
      ]);

      return NextResponse.json({
        ...explanation,
        tracingConfigured,
        staleness,
        assignedRole,
      });
    }

    const folderId = body.folderId;
    const folded = foldDirectories(parseResult.files, parseResult.edges);
    const node = folded.nodes.find((n) => n.id === folderId);
    if (!node) {
      return NextResponse.json(
        { error: `Folder not found in analysis: ${folderId}` },
        { status: 404 },
      );
    }

    const folderFilePaths = new Set(node.files.map((f) => f.path));
    const incomingFrom = Array.from(
      new Set(
        parseResult.edges
          .filter(
            (e) => folderFilePaths.has(e.to) && !folderFilePaths.has(e.from),
          )
          .map((e) => e.from),
      ),
    ).sort();
    const outgoingTo = Array.from(
      new Set(
        parseResult.edges
          .filter(
            (e) => folderFilePaths.has(e.from) && !folderFilePaths.has(e.to),
          )
          .map((e) => e.to),
      ),
    ).sort();

    const [explanation, staleness] = await Promise.all([
      explainFolder({
        supabase,
        organizationId: org.orgId,
        analysisId: body.analysisId,
        folderId: node.id,
        fanIn: node.fanIn,
        fanOut: node.fanOut,
        files: node.files.map((f) => ({
          path: f.path,
          role: f.role,
          contentHash: f.contentHash,
          fanIn: f.fanIn,
          fanOut: f.fanOut,
        })),
        incomingFrom,
        outgoingTo,
      }),
      checkTargetStaleness({
        repoUrl: analysis.project.repoUrl,
        defaultBranch: analysis.project.defaultBranch,
        analysedCommitSha: analysis.commitSha,
      }),
    ]);

    return NextResponse.json({
      ...explanation,
      tracingConfigured,
      staleness,
      assignedRole: null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed generating explanation.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
