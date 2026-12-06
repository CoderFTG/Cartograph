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

type ExplainRequestBody =
  | {
      analysisId?: unknown;
      kind?: "file";
      path?: unknown;
    }
  | {
      analysisId?: unknown;
      kind?: "folder";
      folderId?: unknown;
    };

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

    const body = (await request.json()) as ExplainRequestBody;
    const analysisId =
      typeof body.analysisId === "string" ? body.analysisId.trim() : "";
    if (!analysisId) {
      return NextResponse.json(
        { error: "Missing analysisId." },
        { status: 400 },
      );
    }

    const analysis = await getAnalysisById(analysisId);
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
      const targetPath =
        typeof body.path === "string" ? body.path.trim() : "";
      if (!targetPath) {
        return NextResponse.json(
          { error: "Missing file path." },
          { status: 400 },
        );
      }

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
        .eq("analysis_id", analysisId)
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
      const content = await fetchFileContentAtRef(
        analysis.project.repoUrl,
        ref,
        targetPath,
      );
      if (content === null) {
        return NextResponse.json(
          {
            error: `Could not fetch ${targetPath} from GitHub at ${ref.slice(0, 7)}.`,
          },
          { status: 502 },
        );
      }

      let effectiveRole = file.role;
      let assignedRole: string | null = null;
      if (UNIDENTIFIED_ROLES.has(file.role)) {
        const classified = await classifyFileRole({
          supabase,
          organizationId: org.orgId,
          analysisId,
          fileId: fileRow.id,
          filePath: targetPath,
          contentHash: file.contentHash,
          content,
          imports,
          importedBy,
        });
        if (classified) {
          effectiveRole = classified.role;
          assignedRole = classified.role;
        }
      }

      const [explanation, staleness] = await Promise.all([
        explainFile({
          supabase,
          organizationId: org.orgId,
          analysisId,
          fileId: fileRow.id,
          filePath: targetPath,
          role: effectiveRole,
          contentHash: file.contentHash,
          content,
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

    if (body.kind === "folder") {
      const folderId =
        typeof body.folderId === "string" ? body.folderId.trim() : "";
      if (!folderId) {
        return NextResponse.json(
          { error: "Missing folderId." },
          { status: 400 },
        );
      }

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
          analysisId,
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
    }

    return NextResponse.json(
      { error: "Invalid explanation kind." },
      { status: 400 },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed generating explanation.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
