import { defineRule } from "@oxlint/plugins"
import * as fs from "node:fs"
import * as path from "node:path"
import ts from "typescript-ast"

interface InternalExport {
  readonly fileName: string
  readonly declaration: ts.Node
  readonly name: string
  readonly range: readonly [number, number]
  used: boolean
}

interface Diagnostic {
  readonly fileName: string
  readonly range: readonly [number, number]
  readonly message: string
}

interface Analysis {
  readonly diagnosticsByFile: ReadonlyMap<string, ReadonlyArray<Diagnostic>>
}

interface ImportBinding {
  readonly fileName: string
  readonly importedName: string
}

interface FileInfo {
  readonly fileName: string
  readonly sourceFile: ts.SourceFile
  readonly resolve: (specifier: string) => string | undefined
  readonly imports: Map<string, ImportBinding>
  readonly namespaceImports: Map<string, string>
  readonly internalExports: Map<string, Array<InternalExport>>
  readonly localInternals: Map<string, Array<InternalExport>>
  readonly publicDeclarations: Array<ts.Node>
}

const cache = new Map<string, Analysis>()
const sourceExtensions = [".ts", ".tsx", ".mts", ".cts"]
const workspaceRoots = ["apps", "packages"]
const emittedExtensions = new Map([
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]]
])

function getCwd(context: { readonly cwd?: string; getCwd?: () => string }): string {
  return context.cwd ?? context.getCwd?.() ?? process.cwd()
}

function normalizePathName(filename: string): string {
  return path.resolve(filename).split(path.sep).join("/")
}

function isSourceFile(fileName: string): boolean {
  return sourceExtensions.includes(path.extname(fileName)) &&
    !/\.d\.[cm]?ts$|\.(?:test|spec)\.[cm]?tsx?$/.test(fileName)
}

function findSourceFiles(cwd: string): Array<string> {
  const files: Array<string> = []
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        if (!["dist", "build", "node_modules", "test", "tests", "__tests__"].includes(entry.name)) {
          visit(entryPath)
        }
      } else if (entry.isFile() && isSourceFile(entryPath)) {
        files.push(entryPath)
      }
    }
  }

  for (const root of workspaceRoots) {
    const directory = path.join(cwd, root)
    if (!fs.existsSync(directory)) continue
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const src = path.join(directory, entry.name, "src")
      if (fs.existsSync(src)) visit(src)
    }
  }
  const examples = path.join(cwd, "examples")
  if (fs.existsSync(examples)) visit(examples)
  return files
}

function exportTargets(value: unknown): Array<string> {
  if (typeof value === "string") return [value]
  if (value !== null && typeof value === "object") {
    return Object.values(value).flatMap(exportTargets)
  }
  return []
}

function findWorkspacePackages(cwd: string): Map<string, string> {
  const modules = new Map<string, string>()
  for (const root of workspaceRoots) {
    const directory = path.join(cwd, root)
    if (!fs.existsSync(directory)) continue
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const packageRoot = path.join(directory, entry.name)
      const manifest = path.join(packageRoot, "package.json")
      if (!entry.isDirectory() || !fs.existsSync(manifest)) continue
      const { config, error } = ts.readConfigFile(manifest, ts.sys.readFile)
      if (error !== undefined) continue
      const json = config as {
        readonly name?: string
        readonly exports?: unknown
      } | undefined
      if (typeof json?.name !== "string") continue
      const specifiers = json.exports !== null && typeof json.exports === "object" &&
        Object.keys(json.exports).some((key) => key.startsWith("."))
        ? Object.entries(json.exports)
        : [[".", json.exports ?? "./src/index.ts"]] as const
      for (const [subpath, value] of specifiers) {
        for (const target of exportTargets(value)) {
          const source = resolveSourceFile(path.join(packageRoot, target
            .replace(/^\.\/(?:dist|build)\//, "./src/")
            .replace(/\.d\.([cm]?ts)$/, ".$1")))
          if (source === undefined) continue
          const specifier = subpath === "." ? json.name : `${json.name}/${subpath.slice(2)}`
          modules.set(specifier, source)
          break
        }
      }
    }
  }
  return modules
}

function resolveSourceFile(basePath: string): string | undefined {
  const extension = path.extname(basePath)
  const stem = basePath.slice(0, -extension.length)
  const candidates = [
    basePath,
    ...(emittedExtensions.get(extension) ?? []).map((suffix) => stem + suffix),
    ...sourceExtensions.map((suffix) => basePath + suffix),
    ...sourceExtensions.map((suffix) => path.join(basePath, "index" + suffix))
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && isSourceFile(candidate)) {
      return normalizePathName(candidate)
    }
  }
  return undefined
}

function resolveModule(
  source: string,
  containingFile: string,
  workspacePackages: ReadonlyMap<string, string>
): string | undefined {
  if (source.startsWith("./") || source.startsWith("../")) {
    return resolveSourceFile(path.resolve(path.dirname(containingFile), source))
  }

  return workspacePackages.get(source)
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)
}

function hasExportModifier(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.ExportKeyword)
}

function hasPrivateOrProtectedModifier(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.PrivateKeyword) || hasModifier(node, ts.SyntaxKind.ProtectedKeyword)
}

function hasInternalJSDoc(node: ts.Node): boolean {
  return ts.getJSDocTags(node).some((tag) => tag.tagName.getText() === "internal")
}

function hasInternalApiJSDoc(node: ts.Node): boolean {
  if (hasInternalJSDoc(node)) return true
  if (ts.isVariableDeclaration(node)) {
    return hasInternalJSDoc(node.parent.parent)
  }
  if (ts.isBindingElement(node) && ts.isVariableDeclaration(node.parent.parent)) {
    return hasInternalJSDoc(node.parent.parent.parent)
  }
  return false
}

function isInternalPath(fileName: string): boolean {
  return /\/(?:src|examples)\/(?:.*\/)?internal\//.test(normalizePathName(fileName))
}

function collectBindingNames(name: ts.BindingName, out: Array<ts.Identifier>) {
  if (ts.isIdentifier(name)) {
    out.push(name)
    return
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) {
      collectBindingNames(element.name, out)
    }
  }
}

function getTopLevelDeclarationNameNodes(node: ts.Node): Array<ts.Identifier> {
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isModuleDeclaration(node)) &&
    node.name !== undefined &&
    ts.isIdentifier(node.name)
  ) {
    return [node.name]
  }

  if (ts.isVariableStatement(node)) {
    const names: Array<ts.Identifier> = []
    for (const declaration of node.declarationList.declarations) {
      collectBindingNames(declaration.name, names)
    }
    return names
  }

  return []
}

function getDeclarationForName(node: ts.Node, name: ts.Identifier): ts.Node {
  if (!ts.isVariableStatement(node)) return node

  let result: ts.Node = node
  const visit = (current: ts.Node) => {
    if (ts.isVariableDeclaration(current) || ts.isBindingElement(current)) {
      const names: Array<ts.Identifier> = []
      collectBindingNames(current.name, names)
      if (names.includes(name)) {
        result = current
        return
      }
    }
    ts.forEachChild(current, visit)
  }
  visit(node.declarationList)
  return result
}

function isImportOrExportBinding(identifier: ts.Identifier): boolean {
  const parent = identifier.parent
  return (ts.isImportSpecifier(parent) && (parent.name === identifier || parent.propertyName === identifier)) ||
    (ts.isImportClause(parent) && parent.name === identifier) ||
    (ts.isNamespaceImport(parent) && parent.name === identifier) ||
    (ts.isExportSpecifier(parent) && (parent.name === identifier || parent.propertyName === identifier))
}

function isDeclarationName(identifier: ts.Identifier): boolean {
  const parent = identifier.parent
  return (ts.isVariableDeclaration(parent) && parent.name === identifier) ||
    (ts.isBindingElement(parent) && parent.name === identifier) ||
    (ts.isParameter(parent) && parent.name === identifier) ||
    (ts.isFunctionDeclaration(parent) && parent.name === identifier) ||
    (ts.isClassDeclaration(parent) && parent.name === identifier) ||
    (ts.isInterfaceDeclaration(parent) && parent.name === identifier) ||
    (ts.isTypeAliasDeclaration(parent) && parent.name === identifier) ||
    (ts.isEnumDeclaration(parent) && parent.name === identifier) ||
    (ts.isEnumMember(parent) && parent.name === identifier) ||
    (ts.isModuleDeclaration(parent) && parent.name === identifier)
}

function isNonReferenceName(identifier: ts.Identifier): boolean {
  const parent = identifier.parent
  return isImportOrExportBinding(identifier) ||
    isDeclarationName(identifier) ||
    (ts.isPropertyAccessExpression(parent) && parent.name === identifier) ||
    (ts.isQualifiedName(parent) && parent.right === identifier) ||
    (ts.isPropertyAssignment(parent) && parent.name === identifier) ||
    (ts.isPropertyDeclaration(parent) && parent.name === identifier) ||
    (ts.isPropertySignature(parent) && parent.name === identifier) ||
    (ts.isMethodDeclaration(parent) && parent.name === identifier) ||
    (ts.isMethodSignature(parent) && parent.name === identifier) ||
    (ts.isGetAccessorDeclaration(parent) && parent.name === identifier) ||
    (ts.isSetAccessorDeclaration(parent) && parent.name === identifier)
}

function isInside(node: ts.Node, container: ts.Node): boolean {
  if (node.getSourceFile() !== container.getSourceFile()) return false
  return node.getStart() >= container.getStart() && node.getEnd() <= container.getEnd()
}

function getExports(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileName: string | undefined,
  exportName?: string,
  seen = new Set<string>(),
  omitDefault = false
): ReadonlyArray<InternalExport> {
  if (fileName === undefined) return []
  const file = fileInfos.get(fileName)
  const key = `${fileName}:${exportName ?? "*"}:${omitDefault}`
  if (file === undefined || seen.has(key)) return []
  seen.add(key)

  const internals = new Set(exportName === undefined
    ? Array.from(file.internalExports).flatMap(([name, exports]) =>
      omitDefault && name === "default" ? [] : exports)
    : file.internalExports.get(exportName))
  for (const statement of file.sourceFile.statements) {
    if (!ts.isExportDeclaration(statement)) continue
    const source = statement.moduleSpecifier
    const target = source !== undefined && ts.isStringLiteral(source) ? file.resolve(source.text) : undefined
    const clause = statement.exportClause
    if (clause === undefined) {
      if (exportName === "default") continue
      for (const internal of getExports(fileInfos, target, exportName, seen, true)) internals.add(internal)
    } else if (ts.isNamespaceExport(clause)) {
      if (exportName !== undefined && clause.name.text !== exportName) continue
      for (const internal of getExports(fileInfos, target, undefined, seen)) internals.add(internal)
    } else {
      for (const specifier of clause.elements) {
        if (exportName !== undefined && specifier.name.text !== exportName) continue
        if (omitDefault && specifier.name.text === "default") continue
        const name = (specifier.propertyName ?? specifier.name).text
        const imported = file.imports.get(name)
        const namespace = file.namespaceImports.get(name)
        const exported = source === undefined
          ? file.localInternals.get(name) ?? getExports(fileInfos, imported?.fileName ?? namespace, imported?.importedName, seen)
          : getExports(fileInfos, target, name, seen)
        for (const internal of exported) internals.add(internal)
      }
    }
  }
  return Array.from(internals)
}

function getReExportedInternals(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  specifier: ts.ExportSpecifier
): ReadonlyArray<InternalExport> {
  const exportDeclaration = specifier.parent.parent
  const importedName = (specifier.propertyName ?? specifier.name).text
  if (
    exportDeclaration.moduleSpecifier !== undefined &&
    ts.isStringLiteral(exportDeclaration.moduleSpecifier)
  ) {
    const importedFile = fileInfo.resolve(exportDeclaration.moduleSpecifier.text)
    return getExports(fileInfos, importedFile, importedName)
  }

  const imported = fileInfo.imports.get(importedName)
  return [
    ...(fileInfo.localInternals.get(importedName) ?? []).filter((internal) =>
      internal.range[0] !== specifier.name.getStart()),
    ...getExports(fileInfos, imported?.fileName ?? fileInfo.namespaceImports.get(importedName), imported?.importedName)
  ]
}

function markUsed(exports: ReadonlyArray<InternalExport>, node: ts.Node) {
  for (const internal of exports) {
    if (!isInside(node, internal.declaration)) {
      internal.used = true
    }
  }
}

function addFileDiagnostic(
  diagnosticsByFile: Map<string, Array<Diagnostic>>,
  diagnostic: Diagnostic
) {
  const normalized = normalizePathName(diagnostic.fileName)
  const diagnostics = diagnosticsByFile.get(normalized) ?? []
  diagnostics.push(diagnostic)
  diagnosticsByFile.set(normalized, diagnostics)
}

function addBinding(map: Map<string, Array<InternalExport>>, key: string, internal: InternalExport) {
  const bindings = map.get(key) ?? []
  bindings.push(internal)
  map.set(key, bindings)
}

function addInternalExport(fileInfo: FileInfo, name: ts.Node, declaration: ts.Node, exportedName: string, localName?: string) {
  const internal: InternalExport = {
    fileName: fileInfo.fileName,
    declaration,
    name: exportedName,
    range: [name.getStart(), name.getEnd()],
    used: false
  }
  addBinding(fileInfo.internalExports, exportedName, internal)
  if (localName !== undefined) addBinding(fileInfo.localInternals, localName, internal)
}

function collectFileInfo(
  sourceFile: ts.SourceFile,
  workspacePackages: ReadonlyMap<string, string>
): FileInfo {
  const fileInfo: FileInfo = {
    fileName: normalizePathName(sourceFile.fileName),
    sourceFile,
    resolve: (specifier) => resolveModule(specifier, sourceFile.fileName, workspacePackages),
    imports: new Map(),
    namespaceImports: new Map(),
    internalExports: new Map(),
    localInternals: new Map(),
    publicDeclarations: []
  }
  const publicDeclarationSet = new Set<ts.Node>()
  const isInternalFile = isInternalPath(sourceFile.fileName)
  const locals = new Map<string, ts.Node>()
  for (const statement of sourceFile.statements) {
    for (const name of getTopLevelDeclarationNameNodes(statement)) {
      locals.set(name.text, getDeclarationForName(statement, name))
    }
  }

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const importedFile = fileInfo.resolve(statement.moduleSpecifier.text)
      const importClause = statement.importClause
      if (importedFile === undefined || importClause === undefined) continue

      if (importClause.name !== undefined) {
        fileInfo.imports.set(importClause.name.text, { fileName: importedFile, importedName: "default" })
      }

      const namedBindings = importClause.namedBindings
      if (namedBindings === undefined) continue
      if (ts.isNamespaceImport(namedBindings)) {
        fileInfo.namespaceImports.set(namedBindings.name.text, importedFile)
      } else {
        for (const specifier of namedBindings.elements) {
          const importedName = (specifier.propertyName ?? specifier.name).text
          fileInfo.imports.set(specifier.name.text, { fileName: importedFile, importedName })
        }
      }
      continue
    }

    if (ts.isExportDeclaration(statement)) {
      const tagged = hasInternalApiJSDoc(statement)
      const clause = statement.exportClause
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const specifier of clause.elements) {
          const name = (specifier.propertyName ?? specifier.name).text
          const local = statement.moduleSpecifier === undefined ? locals.get(name) : undefined
          if (tagged || (local !== undefined && hasInternalApiJSDoc(local))) {
            addInternalExport(fileInfo, specifier.name, local ?? specifier, specifier.name.text, local === undefined ? undefined : name)
          }
        }
      } else if (tagged && clause !== undefined) {
        addInternalExport(fileInfo, clause.name, clause, clause.name.text)
      }
      if (!isInternalFile && !tagged) fileInfo.publicDeclarations.push(statement)
      continue
    }

    if (ts.isExportAssignment(statement)) {
      const expression = statement.expression
      const local = ts.isIdentifier(expression) ? locals.get(expression.text) : undefined
      if (hasInternalApiJSDoc(statement) || (local !== undefined && hasInternalApiJSDoc(local))) {
        addInternalExport(fileInfo, expression, local ?? statement, "default", ts.isIdentifier(expression) ? expression.text : undefined)
      } else if (!isInternalFile) {
        fileInfo.publicDeclarations.push(statement)
      }
      continue
    }

    if (!hasExportModifier(statement)) continue

    const names = getTopLevelDeclarationNameNodes(statement)
    const statementIsInternal = hasInternalApiJSDoc(statement)
    if (names.length === 0 && hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
      if (statementIsInternal) addInternalExport(fileInfo, statement, statement, "default")
      else if (!isInternalFile) fileInfo.publicDeclarations.push(statement)
    }
    for (const name of names) {
      const declaration = getDeclarationForName(statement, name)
      const declarationIsInternal = statementIsInternal || hasInternalApiJSDoc(declaration)
      if (declarationIsInternal) {
        addInternalExport(fileInfo, name, declaration,
          hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? "default" : name.text, name.text)
      } else if (!isInternalFile && !publicDeclarationSet.has(statement)) {
        fileInfo.publicDeclarations.push(statement)
        publicDeclarationSet.add(statement)
      }
    }
  }

  return fileInfo
}

function markNamespaceReference(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  namespace: ts.Identifier,
  name: ts.Identifier
) {
  const importedFile = fileInfo.namespaceImports.get(namespace.text)
  markUsed(getExports(fileInfos, importedFile, name.text), name)
}

function markDynamicImport(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  importCall: ts.CallExpression
) {
  const specifier = importCall.arguments[0]
  if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return
  const importedFile = fileInfo.resolve(specifier.text)
  if (importedFile === undefined) return
  markUsed(getExports(fileInfos, importedFile), importCall)
}

function scanUsage(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo
) {
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined && ts.isIdentifier(node.initializer)) {
      const importedFile = fileInfo.namespaceImports.get(node.initializer.text)
      for (const element of node.name.elements) {
        const name = element.propertyName ?? element.name
        if (ts.isIdentifier(name) && element.dotDotDotToken === undefined)
          markUsed(getExports(fileInfos, importedFile, name.text), name)
        if (ts.isStringLiteral(name))
          markUsed(getExports(fileInfos, importedFile, name.text), name)
        if (element.dotDotDotToken !== undefined)
          markUsed(getExports(fileInfos, importedFile), element)
      }
    } else if (ts.isExportSpecifier(node)) {
      markUsed(getReExportedInternals(fileInfos, fileInfo, node), node)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)) {
      markUsed(getExports(fileInfos, fileInfo.resolve(node.argument.literal.text),
        node.qualifier === undefined ? undefined : firstName(node.qualifier).text), node)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      markDynamicImport(fileInfos, fileInfo, node)
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && ts.isIdentifier(node.name)) {
      markNamespaceReference(fileInfos, fileInfo, node.expression, node.name)
    } else if (ts.isQualifiedName(node) && ts.isIdentifier(node.left)) {
      markNamespaceReference(fileInfos, fileInfo, node.left, node.right)
    } else if (ts.isIdentifier(node) && !isNonReferenceName(node)) {
      if (!ts.isExportAssignment(node.parent)) markUsed(fileInfo.localInternals.get(node.text) ?? [], node)
      const imported = fileInfo.imports.get(node.text)
      markUsed(getExports(fileInfos, imported?.fileName, imported?.importedName ?? ""), node)
    }
    ts.forEachChild(node, visit)
  }
  visit(fileInfo.sourceFile)
}

function isTypeParameterReference(identifier: ts.Identifier): boolean {
  if (!ts.isTypeReferenceNode(identifier.parent) || identifier.parent.typeName !== identifier) return false
  for (let scope = identifier.parent.parent; scope !== undefined; scope = scope.parent) {
    if (ts.isTypeAliasDeclaration(scope) || ts.isInterfaceDeclaration(scope) ||
      ts.isClassLike(scope) || ts.isFunctionLike(scope)) {
      if (scope.typeParameters?.some((parameter) => parameter.name.text === identifier.text)) return true
    }
    if (ts.isMappedTypeNode(scope) && scope.typeParameter.name.text === identifier.text) return true
  }
  return false
}

function findInternalReferences(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  node: ts.Node
) {
  const visit = (current: ts.Node) => {
    if (ts.isPropertyAccessExpression(current) && ts.isIdentifier(current.expression)) {
      const importedFile = fileInfo.namespaceImports.get(current.expression.text)
      for (const internal of getExports(fileInfos, importedFile, current.name.text)) {
        diagnostics.push({
          fileName: fileInfo.fileName,
          range: [current.name.getStart(), current.name.getEnd()],
          message: `Do not reference @internal export "${internal.name}" in a public exported type signature`
        })
      }
    } else if (ts.isQualifiedName(current) && ts.isIdentifier(current.left)) {
      const importedFile = fileInfo.namespaceImports.get(current.left.text)
      for (const internal of getExports(fileInfos, importedFile, current.right.text)) {
        diagnostics.push({
          fileName: fileInfo.fileName,
          range: [current.right.getStart(), current.right.getEnd()],
          message: `Do not reference @internal export "${internal.name}" in a public exported type signature`
        })
      }
    } else if (ts.isImportTypeNode(current) && ts.isLiteralTypeNode(current.argument) &&
      ts.isStringLiteral(current.argument.literal)) {
      const importedFile = fileInfo.resolve(current.argument.literal.text)
      const qualifier = current.qualifier
      const referenced = qualifier === undefined
        ? Array.from(fileInfos.get(importedFile ?? "")?.internalExports.values() ?? []).flat()
        : getExports(fileInfos, importedFile, firstName(qualifier).text)
      for (const internal of referenced) {
        diagnostics.push({
          fileName: fileInfo.fileName,
          range: [current.argument.getStart(), current.argument.getEnd()],
          message: `Do not reference @internal export "${internal.name}" in a public exported type signature`
        })
      }
      for (const type of current.typeArguments ?? []) visit(type)
      return
    } else if (ts.isIdentifier(current) && !isNonReferenceName(current) && !isTypeParameterReference(current)) {
      const localExports = fileInfo.localInternals.get(current.text) ?? []
      const imported = fileInfo.imports.get(current.text)
      const importedExports = getExports(
        fileInfos,
        imported?.fileName ?? fileInfo.namespaceImports.get(current.text),
        imported?.importedName
      )
      if ((ts.isQualifiedName(current.parent) && current.parent.left === current) ||
        (ts.isPropertyAccessExpression(current.parent) && current.parent.expression === current)) {
        if (fileInfo.namespaceImports.has(current.text)) return
      }

      for (const internal of [...localExports, ...importedExports]) {
        diagnostics.push({
          fileName: fileInfo.fileName,
          range: [current.getStart(), current.getEnd()],
          message: `Do not reference @internal export "${internal.name}" in a public exported type signature`
        })
      }
    }
    ts.forEachChild(current, visit)
  }
  visit(node)
}

function firstName(node: ts.EntityName): ts.Identifier {
  return ts.isIdentifier(node) ? node : firstName(node.left)
}

function scanTypeParameters(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  typeParameters: ts.NodeArray<ts.TypeParameterDeclaration> | undefined
) {
  if (typeParameters === undefined) return
  for (const typeParameter of typeParameters) {
    if (typeParameter.constraint !== undefined) {
      findInternalReferences(fileInfos, fileInfo, diagnostics, typeParameter.constraint)
    }
    if (typeParameter.default !== undefined) {
      findInternalReferences(fileInfos, fileInfo, diagnostics, typeParameter.default)
    }
  }
}

function scanParameterTypes(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  parameters: ts.NodeArray<ts.ParameterDeclaration>
) {
  for (const parameter of parameters) {
    if (parameter.type !== undefined) {
      findInternalReferences(fileInfos, fileInfo, diagnostics, parameter.type)
    }
  }
}

function scanFunctionLikeSignature(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  node: ts.SignatureDeclarationBase
) {
  scanTypeParameters(fileInfos, fileInfo, diagnostics, node.typeParameters)
  scanParameterTypes(fileInfos, fileInfo, diagnostics, node.parameters)
  if (node.type !== undefined) {
    findInternalReferences(fileInfos, fileInfo, diagnostics, node.type)
  }
}

function scanClassMemberSignature(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  member: ts.ClassElement
) {
  if (hasInternalJSDoc(member)) return
  if (hasPrivateOrProtectedModifier(member)) return
  if (
    ts.isMethodDeclaration(member) ||
    ts.isConstructorDeclaration(member) ||
    ts.isGetAccessorDeclaration(member) ||
    ts.isSetAccessorDeclaration(member)
  ) {
    scanFunctionLikeSignature(fileInfos, fileInfo, diagnostics, member)
  } else if (ts.isPropertyDeclaration(member) && member.type !== undefined) {
    findInternalReferences(fileInfos, fileInfo, diagnostics, member.type)
  }
}

function scanInterfaceMemberSignature(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  member: ts.TypeElement
) {
  if (hasInternalJSDoc(member)) return
  if (
    ts.isMethodSignature(member) || ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member)
  ) {
    scanFunctionLikeSignature(fileInfos, fileInfo, diagnostics, member)
  } else if (ts.isPropertySignature(member) && member.type !== undefined) {
    findInternalReferences(fileInfos, fileInfo, diagnostics, member.type)
  } else if (ts.isIndexSignatureDeclaration(member)) {
    scanFunctionLikeSignature(fileInfos, fileInfo, diagnostics, member)
  }
}

function scanPublicSignature(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  node: ts.Node
) {
  if (ts.isFunctionDeclaration(node)) {
    scanFunctionLikeSignature(fileInfos, fileInfo, diagnostics, node)
  } else if (ts.isVariableStatement(node)) {
    for (const declaration of node.declarationList.declarations) {
      if (declaration.type !== undefined) {
        findInternalReferences(fileInfos, fileInfo, diagnostics, declaration.type)
      }
      if (declaration.initializer !== undefined) {
        scanPublicAlias(fileInfos, fileInfo, diagnostics, declaration.initializer)
      }
    }
  } else if (ts.isTypeAliasDeclaration(node)) {
    scanTypeParameters(fileInfos, fileInfo, diagnostics, node.typeParameters)
    findInternalReferences(fileInfos, fileInfo, diagnostics, node.type)
  } else if (ts.isInterfaceDeclaration(node)) {
    scanTypeParameters(fileInfos, fileInfo, diagnostics, node.typeParameters)
    for (const heritage of node.heritageClauses ?? []) {
      for (const type of heritage.types) {
        findInternalReferences(fileInfos, fileInfo, diagnostics, type)
      }
    }
    for (const member of node.members) {
      scanInterfaceMemberSignature(fileInfos, fileInfo, diagnostics, member)
    }
  } else if (ts.isClassDeclaration(node)) {
    scanTypeParameters(fileInfos, fileInfo, diagnostics, node.typeParameters)
    for (const heritage of node.heritageClauses ?? []) {
      for (const type of heritage.types) {
        findInternalReferences(fileInfos, fileInfo, diagnostics, type)
      }
    }
    for (const member of node.members) {
      scanClassMemberSignature(fileInfos, fileInfo, diagnostics, member)
    }
  } else if (ts.isExportDeclaration(node)) {
    const report = (name: ts.Node, internals: ReadonlyArray<InternalExport>) => {
      for (const internal of internals) {
        diagnostics.push({
          fileName: fileInfo.fileName,
          range: [name.getStart(), name.getEnd()],
          message: `Do not re-export @internal export "${internal.name}" from a public module`
        })
      }
    }
    if (node.exportClause !== undefined && ts.isNamedExports(node.exportClause)) {
      for (const specifier of node.exportClause.elements) {
        report(specifier.propertyName ?? specifier.name,
          getReExportedInternals(fileInfos, fileInfo, specifier))
      }
    } else if (node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      const internals = getExports(fileInfos, fileInfo.resolve(node.moduleSpecifier.text),
        undefined, new Set(), node.exportClause === undefined)
      report(node.exportClause ?? node.moduleSpecifier, internals)
    }
  } else if (ts.isExportAssignment(node)) {
    scanPublicAlias(fileInfos, fileInfo, diagnostics, node.expression)
  }
}

function scanPublicAlias(
  fileInfos: ReadonlyMap<string, FileInfo>,
  fileInfo: FileInfo,
  diagnostics: Array<Diagnostic>,
  expression: ts.Expression
) {
  let internals: ReadonlyArray<InternalExport> = []
  if (ts.isIdentifier(expression)) {
    const imported = fileInfo.imports.get(expression.text)
    const namespace = fileInfo.namespaceImports.get(expression.text)
    internals = [
      ...(fileInfo.localInternals.get(expression.text) ?? []),
      ...getExports(fileInfos, imported?.fileName ?? namespace, imported?.importedName)
    ]
  } else if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
    internals = getExports(fileInfos, fileInfo.namespaceImports.get(expression.expression.text), expression.name.text)
  }
  for (const internal of internals) {
    diagnostics.push({
      fileName: fileInfo.fileName,
      range: [expression.getStart(), expression.getEnd()],
      message: `Do not re-export @internal export "${internal.name}" from a public module`
    })
  }
}

function scanEmittedSignatures(
  fileInfos: ReadonlyMap<string, FileInfo>,
  workspacePackages: ReadonlyMap<string, string>,
  diagnosticsByFile: Map<string, Array<Diagnostic>>
) {
  if (!Array.from(fileInfos.values()).some((file) => file.internalExports.size > 0)) return

  const program = ts.createProgram({
    rootNames: Array.from(fileInfos.keys()),
    options: {
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
      types: [],
      strict: true,
      exactOptionalPropertyTypes: true,
      jsx: ts.JsxEmit.Preserve,
      declaration: true,
      emitDeclarationOnly: true,
      stripInternal: true,
      noCheck: true,
      paths: Object.fromEntries(Array.from(workspacePackages, ([name, fileName]) => [name, [fileName]]))
    }
  })
  program.emit(undefined, (_fileName, contents, _writeBOM, _onError, sources) => {
    const source = sources?.[0]
    if (source === undefined || isInternalPath(source.fileName)) return
    const original = fileInfos.get(normalizePathName(source.fileName))
    if (original === undefined) return

    // Declaration emit retains exactly the local declarations and imports the
    // compiler needs to describe the module, including inferred return types.
    const emitted = ts.createSourceFile(source.fileName, contents, ts.ScriptTarget.Latest, true)
    const fileInfo = { ...collectFileInfo(emitted, workspacePackages), localInternals: original.localInternals }
    const reported = new Set(diagnosticsByFile.get(original.fileName)?.map((item) => item.message))
    const originalBindings = new Map(original.sourceFile.statements.flatMap((statement) =>
      getTopLevelDeclarationNameNodes(statement).map((name) => [name.text, name] as const)))
    for (const statement of emitted.statements) {
      if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) continue
      const diagnostics: Array<Diagnostic> = []
      findInternalReferences(fileInfos, fileInfo, diagnostics, statement)
      for (const diagnostic of diagnostics) {
        if (reported.has(diagnostic.message)) continue
        reported.add(diagnostic.message)
        const originalName = getTopLevelDeclarationNameNodes(statement)
          .map((name) => originalBindings.get(name.text)).find((name) => name !== undefined)
        const location = originalName ?? original.publicDeclarations[0] ?? original.sourceFile.statements[0]
        if (location !== undefined) {
          addFileDiagnostic(diagnosticsByFile, {
            ...diagnostic,
            range: [location.getStart(), location.getEnd()]
          })
        }
      }
    }
  }, undefined, true)
}

function analyze(cwd: string): Analysis {
  const normalizedCwd = normalizePathName(cwd)
  const cached = cache.get(normalizedCwd)
  if (cached !== undefined) return cached

  const workspacePackages = findWorkspacePackages(cwd)
  const entryFiles = new Set(workspacePackages.values())
  const fileInfos = new Map<string, FileInfo>()
  for (const fileName of findSourceFiles(cwd)) {
    const sourceFile = ts.createSourceFile(fileName, fs.readFileSync(fileName, "utf8"), ts.ScriptTarget.Latest, true)
    const fileInfo = collectFileInfo(sourceFile, workspacePackages)
    fileInfos.set(fileInfo.fileName, fileInfo)
  }

  for (const fileInfo of fileInfos.values()) {
    scanUsage(fileInfos, fileInfo)
  }

  const diagnosticsByFile = new Map<string, Array<Diagnostic>>()

  for (const fileInfo of fileInfos.values()) {
    const diagnostics: Array<Diagnostic> = []
    for (const declaration of fileInfo.publicDeclarations) {
      scanPublicSignature(fileInfos, fileInfo, diagnostics, declaration)
    }
    for (const diagnostic of diagnostics) {
      addFileDiagnostic(diagnosticsByFile, diagnostic)
    }

    for (const exportsForName of fileInfo.internalExports.values()) {
      for (const internal of exportsForName) {
        if (entryFiles.has(fileInfo.fileName)) {
          addFileDiagnostic(diagnosticsByFile, {
            fileName: internal.fileName,
            range: internal.range,
            message: `Do not expose @internal export "${internal.name}" from a package entry point`
          })
        }
        if (!internal.used) {
          addFileDiagnostic(diagnosticsByFile, {
            fileName: internal.fileName,
            range: internal.range,
            message: `@internal export "${internal.name}" is not used by production sources`
          })
        }
      }
    }
  }

  scanEmittedSignatures(fileInfos, workspacePackages, diagnosticsByFile)

  for (const diagnostics of diagnosticsByFile.values()) {
    diagnostics.sort((self, that) => self.range[0] - that.range[0])
  }

  const analysis = { diagnosticsByFile }
  cache.set(normalizedCwd, analysis)
  return analysis
}

const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow unused @internal exports, public re-exports, and references from public type signatures"
    }
  },
  create(context) {
    const analysis = analyze(getCwd(context))
    const diagnostics = analysis.diagnosticsByFile.get(normalizePathName(context.filename)) ?? []

    return {
      Program() {
        for (const diagnostic of diagnostics) {
          context.report({
            node: { range: [diagnostic.range[0], diagnostic.range[1]] },
            message: diagnostic.message
          })
        }
      }
    }
  }
})

export default rule
