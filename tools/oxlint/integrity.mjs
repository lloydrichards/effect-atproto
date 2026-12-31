import { Array as Arr, Record as Rec, String as Text } from "effect";
import ts from "typescript-ast";
import { fail } from "./scan.mjs";

const printer = ts.createPrinter({ removeComments: true });

const render = (node) =>
  printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile());

function fields(node) {
  if (!node || !ts.isObjectLiteralExpression(node)) return new Map();

  return new Map(
    Arr.flatMap(node.properties, (property) =>
      ts.isPropertyAssignment(property)
        ? [[property.name.text, property.initializer]]
        : [],
    ),
  );
}

function items(node) {
  return ts.isArrayLiteralExpression(node) ? node.elements : [node];
}

// Keep file and rule identities attached to permissions, even when a PR
// removes another permission in the same list.
function permissions(node, limits, group) {
  Arr.forEach(items(node), (entry) => {
    const values = fields(entry);
    const file = values.get("file");

    if (!file) return;

    Arr.forEach(["operations", "bridges"], (kind) => {
      const list = values.get(kind);
      const rule = values.get("rule")?.text ?? kind;

      if (list)
        Arr.forEach(items(list), (item) =>
          limits.add(`${group} ${file.text} ${rule} ${render(item)}`),
        );
    });
  });
}

// Compare the operation list separately so removing a permission is allowed.
// Keep the severity, adapter kind and any other options on the override.
function boundarySettings(setting, scope, limits) {
  const tuple = items(setting);
  const options = fields(tuple[1]);
  const list = options.get("operations") ?? tuple[2];

  if (!list) {
    limits.add(scope + " " + render(setting));

    return;
  }

  const settings = Arr.flatMap(tuple, (node) => {
    if (node === list) return [];

    if (node === tuple[1] && options.has("operations"))
      return Arr.map(
        Arr.filter(node.properties, (p) => p.initializer !== list),
        render,
      );

    return [render(node)];
  });

  limits.add(scope + " settings " + Arr.join(settings, " "));
  Arr.forEach(items(list), (item) =>
    limits.add(scope + " operation " + render(item)),
  );
}

function policy(path, source) {
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);

  if (tree.parseDiagnostics.length) fail("Cannot parse " + path);

  const required = new Set();
  const limits = new Set();

  function rules(node, scope) {
    fields(node).forEach((value, name) => {
      const fact = `${scope} ${name} ${render(value)}`;

      if (["off", "warn", "0", "1"].includes(items(value)[0]?.text))
        limits.add(fact);
      else required.add(fact);
    });
  }

  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const name = node.name.text;
      const value = node.initializer;

      if (name === "coverage") rules(value.expression ?? value, "ratchet");

      if (name === "capabilities")
        Arr.forEach(items(value), (item) => required.add(render(item)));

      if (
        [
          "runtime",
          "runtimeAdapters",
          "providers",
          "nativeSites",
          "hostSites",
        ].includes(name)
      )
        permissions(value, limits, name);
    }

    if (ts.isPropertyAssignment(node)) {
      const key = node.name.text;
      const value = node.initializer;
      const files = fields(node.parent).get("files");

      if (key === "rules" && files && path === "oxlint.policy.ts") {
        fields(value).forEach((setting, rule) =>
          boundarySettings(setting, render(files) + " " + rule, limits),
        );
      } else if (["rules", "options", "categories"].includes(key)) {
        rules(value, files ? render(files) : key);
      } else if (["extends", "plugins", "jsPlugins"].includes(key)) {
        Arr.forEach(items(value), (item) =>
          required.add(key + " " + render(item)),
        );
      } else if (key === "ignorePatterns") {
        Arr.forEach(items(value), (item) =>
          limits.add("ignore " + render(item)),
        );
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(tree);

  return { required, limits };
}

const strict = [
  "strict",
  "noImplicitAny",
  "noImplicitThis",
  "strictBindCallApply",
  "strictBuiltinIteratorReturn",
  "strictFunctionTypes",
  "strictNullChecks",
  "strictPropertyInitialization",
  "alwaysStrict",
  "useUnknownInCatchVariables",
  "exactOptionalPropertyTypes",
  "noFallthroughCasesInSwitch",
  "noImplicitOverride",
  "noImplicitReturns",
  "noPropertyAccessFromIndexSignature",
  "noUncheckedIndexedAccess",
  "noUnusedLocals",
  "noUnusedParameters",
  "forceConsistentCasingInFileNames",
];

function jsonPolicy(path, source) {
  const { config, error } = ts.parseConfigFileTextToJson(path, source || "{}");

  if (error || !config) fail("Cannot parse " + path);

  if (path.endsWith("inline-directive-baseline.json")) {
    const entries = Arr.flatMap(Rec.toEntries(config), ([file, comments]) =>
      Arr.map(comments, (comment) => file + " " + comment),
    );

    const limits = new Set(entries);

    if (entries.length !== limits.size) limits.add("duplicate suppression");

    return { required: new Set(), limits };
  }

  if (path.endsWith("package.json")) {
    const scripts = [
      "check",
      "lint",
      "lint:fix",
      "lint:integrity",
      "lint:rules",
      "lint:policy",
      "lint:directives",
      "lint:enforcement",
      "type-check",
      "check:jev",
      "infra:check",
    ];

    const entries = Arr.flatMap(scripts, (key) =>
      Arr.map(
        config.scripts?.[key]?.split("&&") ?? [],
        (command) => key + " " + Text.trim(command),
      ),
    );

    return { required: new Set(entries), limits: new Set() };
  }

  return compilerPolicy(config, source);
}

function compilerPolicy(config, source) {
  const options = config.compilerOptions ?? {};
  const required = new Set(Arr.filter(strict, (key) => options[key] === true));
  const limits = new Set(Arr.filter(strict, (key) => options[key] === false));

  Arr.forEach(["skipLibCheck", "noCheck"], (key) => {
    if (options[key] === false) required.add(key + " disabled");

    if (options[key] === true) limits.add(key);
  });

  if (source && !config.include && !config.files)
    required.add("implicit project inputs");

  Arr.forEach(["include", "files", "references"], (key) =>
    Arr.forEach(config[key] ?? [], (entry) =>
      required.add(key + " " + (key === "references" ? entry.path : entry)),
    ),
  );

  if (config.extends) required.add("extends " + config.extends);
  Arr.forEach(config.exclude ?? [], (pattern) =>
    limits.add("exclude " + pattern),
  );

  return { required, limits };
}

export function regressions(path, before, after, deleted = []) {
  const read = path.endsWith(".json") ? jsonPolicy : policy;
  const base = read(path, before);
  const head = read(path, after);

  // A tsconfig can drop an explicit file when the same change deletes it.
  const directory = path.slice(0, path.lastIndexOf("/") + 1);

  for (const file of deleted) {
    if (file.startsWith(directory))
      base.required.delete("files " + file.slice(directory.length));
  }

  return [
    ...Arr.map(
      [...base.required.difference(head.required)],
      (item) => "Lost check: " + item,
    ),
    ...Arr.map(
      [...head.limits.difference(base.limits)],
      (item) => "Added exception: " + item,
    ),
  ];
}
