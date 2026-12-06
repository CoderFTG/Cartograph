import { Node, type SourceFile, SyntaxKind } from "ts-morph";

export interface CommonJsExportInfo {
  /** Distinct named properties exported via CommonJS (`exports.x`, `module.exports.x`, `module.exports = { x }`). */
  names: string[];
  /** True when `module.exports = ...` is assigned. */
  hasDefaultExport: boolean;
  /** Count of `module.exports = require("...")`, `exports.x = require("...")`, or `...require("...")` spreads. */
  reExportCount: number;
}

function isModuleExportsTarget(node: Node): boolean {
  return (
    Node.isPropertyAccessExpression(node) &&
    Node.isIdentifier(node.getExpression()) &&
    node.getExpression().getText() === "module" &&
    node.getName() === "exports"
  );
}

function isExportsTarget(node: Node): boolean {
  return (
    (Node.isIdentifier(node) && node.getText() === "exports") ||
    isModuleExportsTarget(node)
  );
}

function isRequireLiteralCall(node: Node): boolean {
  if (!Node.isCallExpression(node)) return false;
  const expr = node.getExpression();
  if (!Node.isIdentifier(expr) || expr.getText() !== "require") {
    return false;
  }
  const firstArg = node.getArguments()[0];
  return Boolean(
    firstArg &&
      (Node.isStringLiteral(firstArg) ||
        Node.isNoSubstitutionTemplateLiteral(firstArg)),
  );
}

function getPropertyNameText(nameNode: Node): string | undefined {
  if (Node.isIdentifier(nameNode)) {
    return nameNode.getText();
  }
  if (
    Node.isStringLiteral(nameNode) ||
    Node.isNoSubstitutionTemplateLiteral(nameNode)
  ) {
    return nameNode.getLiteralValue();
  }
  return undefined;
}

/**
 * Extracts CommonJS export names, default assignment presence, and
 * `require()`-based re-exports from a parsed source file.
 */
export function extractCommonJsExports(
  sourceFile: SourceFile,
): CommonJsExportInfo {
  const names = new Set<string>();
  let hasDefaultExport = false;
  let reExportCount = 0;

  for (const bin of sourceFile.getDescendantsOfKind(
    SyntaxKind.BinaryExpression,
  )) {
    if (bin.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) {
      continue;
    }

    const left = bin.getLeft();
    const right = bin.getRight();

    if (isModuleExportsTarget(left)) {
      hasDefaultExport = true;

      if (Node.isObjectLiteralExpression(right)) {
        for (const prop of right.getProperties()) {
          if (Node.isPropertyAssignment(prop)) {
            const propName = getPropertyNameText(prop.getNameNode());
            if (propName) names.add(propName);
          } else if (Node.isShorthandPropertyAssignment(prop)) {
            names.add(prop.getName());
          } else if (Node.isMethodDeclaration(prop)) {
            const propName = getPropertyNameText(prop.getNameNode());
            if (propName) names.add(propName);
          } else if (
            Node.isSpreadAssignment(prop) &&
            isRequireLiteralCall(prop.getExpression())
          ) {
            reExportCount += 1;
          }
        }
      } else if (isRequireLiteralCall(right)) {
        reExportCount += 1;
      }
      continue;
    }

    if (
      Node.isPropertyAccessExpression(left) &&
      isExportsTarget(left.getExpression())
    ) {
      names.add(left.getName());
      if (isRequireLiteralCall(right)) {
        reExportCount += 1;
      }
    }
  }

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    const expr = call.getExpression();
    if (
      !Node.isPropertyAccessExpression(expr) ||
      !Node.isIdentifier(expr.getExpression()) ||
      expr.getExpression().getText() !== "Object" ||
      expr.getName() !== "defineProperty"
    ) {
      continue;
    }

    const args = call.getArguments();
    if (args.length < 2 || !isExportsTarget(args[0])) {
      continue;
    }

    const keyArg = args[1];
    if (
      Node.isStringLiteral(keyArg) ||
      Node.isNoSubstitutionTemplateLiteral(keyArg)
    ) {
      names.add(keyArg.getLiteralValue());
    }
  }

  return {
    names: Array.from(names),
    hasDefaultExport,
    reExportCount,
  };
}
