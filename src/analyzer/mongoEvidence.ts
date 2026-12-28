import { getBindingIdentifiers, VISITOR_KEYS } from "@babel/types";
import type * as t from "@babel/types";
import type { WorkspaceFile } from "../types";
import { erId, erName, type ErEntity, type ErField, type ErReference } from "./erEvidence";
import { relativeModulePath } from "./jsModuleResolution";
import { parseSource } from "./typescriptSourceAnalyzer";

type Binding = { source: string; name: string };
type Routine = { name: string; node: t.FunctionDeclaration; exported: boolean };
type Unit = { file: WorkspaceFile; imports: Map<string, Binding>; routines: Routine[]; types: Map<string, ErField[]> };
export interface MongoOperation { owner: string; path: string; line: number; collection: string; method: string }

const operations = new Set(["find", "findOne", "aggregate", "countDocuments", "distinct",
  "insertOne", "insertMany", "replaceOne", "updateOne", "updateMany", "deleteOne", "deleteMany",
  "findOneAndUpdate", "findOneAndDelete", "findOneAndReplace", "bulkWrite", "createIndex"]);
const line = (node: t.Node) => node.loc?.start.line ?? 1;
const literal = (node: t.Node | undefined) => node?.type === "StringLiteral" ? erName(node.value) : undefined;
const property = (node: t.Node) => node.type === "Identifier" ? erName(node.name) : literal(node);
const unawait = (node: t.Node | null | undefined): t.Node | undefined => node?.type === "AwaitExpression" ? node.argument : node ?? undefined;
const member = (node: t.Node | undefined) =>
  node?.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed
    ? { name: property(node.callee.property), receiver: node.callee.object, args: node.arguments,
        argument: node.typeArguments?.params[0] }
    : undefined;

function fields(members: t.TSTypeElement[], file: string): ErField[] {
  return members.flatMap(field => {
    if (field.type !== "TSPropertySignature" || field.computed) return [];
    const name = property(field.key);
    const type = field.typeAnnotation?.typeAnnotation;
    const label = type?.type === "TSTypeReference" && type.typeName.type === "Identifier"
      ? erName(type.typeName.name)
      : type?.type === "TSArrayType" ? (type.elementType.type === "TSStringKeyword" ? "string[]" : "array") : type?.type === "TSTypeLiteral" ? "object"
        : type?.type.endsWith("Keyword") ? type.type.slice(2, -7).toLowerCase() : undefined;
    return name ? [{ name, type: label, file, line: line(field) }] : [];
  });
}

function readUnit(file: WorkspaceFile): Unit | undefined {
  const parsed = parseSource(file);
  if (!parsed || parsed.end !== file.content.length || (parsed as t.File & { errors?: unknown[] }).errors?.length) return;
  const unit: Unit = { file, imports: new Map(), routines: [], types: new Map() };
  for (const statement of parsed.program.body) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        if (specifier.type !== "ImportSpecifier") continue;
        const name = property(specifier.imported);
        if (name) unit.imports.set(specifier.local.name, { source: statement.source.value, name });
      }
    }
    const exported = statement.type === "ExportNamedDeclaration";
    const decl = exported ? statement.declaration : statement;
    if (decl?.type === "FunctionDeclaration" && decl.id) unit.routines.push({ name: decl.id.name, node: decl, exported });
    if (decl?.type === "TSInterfaceDeclaration") unit.types.set(decl.id.name, fields(decl.body.body, file.path));
    if (decl?.type === "TSTypeAliasDeclaration" && decl.typeAnnotation.type === "TSTypeLiteral") {
      unit.types.set(decl.id.name, fields(decl.typeAnnotation.members, file.path));
    }
  }
  return unit;
}

function mongoReturn(unit: Unit, routine: Routine, name: string): boolean {
  let type = routine.node.returnType?.type === "TSTypeAnnotation" ? routine.node.returnType.typeAnnotation : undefined;
  if (type?.type === "TSTypeReference" && type.typeName.type === "Identifier" && type.typeName.name === "Promise") {
    type = type.typeArguments?.params[0];
  }
  const imported = type?.type === "TSTypeReference" && type.typeName.type === "Identifier"
    ? unit.imports.get(type.typeName.name) : undefined;
  return imported?.source === "mongodb" && imported.name === name;
}

export function analyzeMongo(files: WorkspaceFile[], cancelled: () => boolean) {
  const entities: ErEntity[] = [];
  const crud: MongoOperation[] = [];
  if (!files.some(file => /['"]mongodb['"]/.test(file.content))) return { entities, operations: crud };
  const units = new Map<string, Unit>();
  for (const file of files) {
    if (cancelled()) return { entities, operations: crud };
    if (!/\.[cm]?[jt]sx?$/.test(file.path)) continue;
    try {
      const unit = readUnit(file);
      if (unit) units.set(file.path, unit);
    } catch {
      // Incomplete syntax provides no usable MongoDB binding evidence.
    }
  }
  const paths = new Set(units.keys());
  const importedUnit = (unit: Unit, imported: Binding) => {
    const path = relativeModulePath(unit.file.path, imported.source, paths, paths);
    return path ? units.get(path) : undefined;
  };
  function resolveRoutine(unit: Unit, node: t.Node | undefined) {
    const value = unawait(node);
    if (value?.type !== "CallExpression" || value.callee.type !== "Identifier") return;
    const name = value.callee.name;
    const imported = unit.imports.get(name);
    const target = imported ? importedUnit(unit, imported) : unit;
    const routines = target?.routines.filter(r => r.name === (imported?.name ?? name) && (!imported || r.exported));
    return target && routines?.length === 1 ? { unit: target, routine: routines[0] } : undefined;
  }
  const localNames = (statements: readonly t.Node[]) => statements.flatMap(statement => {
    if (statement.type === "VariableDeclaration") return statement.declarations.flatMap(decl =>
      Object.keys(getBindingIdentifiers(decl.id)));
    if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") return statement.id ? [statement.id.name] : [];
    return [];
  });
  const shadowsRoutine = (routine: Routine, node: t.Node | null | undefined) => {
    const call = unawait(node);
    if (call?.type !== "CallExpression" || call.callee.type !== "Identifier") return false;
    const name = call.callee.name;
    return localNames(routine.node.body.body).includes(name) ||
      routine.node.params.some(param => Object.prototype.hasOwnProperty.call(getBindingIdentifiers(param), name));
  };
  const collectionByRoutine = new Map<t.FunctionDeclaration, ErEntity>();
  const declarations = (routine: Routine) => routine.node.body.body.flatMap(statement =>
    statement.type === "VariableDeclaration" && statement.kind === "const" ? statement.declarations : []);
  const initializer = (routine: Routine, name: string) => declarations(routine)
    .find(d => d.id.type === "Identifier" && d.id.name === name)?.init;

  for (const unit of units.values()) for (const routine of unit.routines) {
    for (const statement of routine.node.body.body) {
      if (statement.type !== "ReturnStatement") continue;
      const call = member(unawait(statement.argument));
      const name = literal(call?.args[0]);
      if (call?.name !== "collection" || !name) continue;
      const receiver = call.receiver.type === "Identifier" ? initializer(routine, call.receiver.name) : call.receiver;
      const producer = shadowsRoutine(routine, receiver) ? undefined : resolveRoutine(unit, unawait(receiver));
      if (!mongoReturn(unit, routine, "Collection") && !(producer && mongoReturn(producer.unit, producer.routine, "Db"))) continue;
      const typeName = call.argument?.type === "TSTypeReference" && call.argument.typeName.type === "Identifier"
        ? call.argument.typeName.name : undefined;
      const imported = typeName && unit.imports.get(typeName);
      const documentFields = typeName ? (imported ? importedUnit(unit, imported)?.types.get(imported.name) : unit.types.get(typeName)) : undefined;
      const site = { file: unit.file.path, line: line(statement) };
      const entity: ErEntity = { id: erId("MongoDB", site.file, site.line, name), name, format: "MongoDB", site,
        fields: documentFields ?? [], keys: [], references: [] };
      entities.push(entity);
      if (!collectionByRoutine.has(routine.node)) collectionByRoutine.set(routine.node, entity);
    }
  }

  for (const unit of units.values()) for (const routine of unit.routines) {
    const collections = new Map<string, ErEntity>();
    for (const decl of declarations(routine)) {
      const producer = shadowsRoutine(routine, decl.init) ? undefined : resolveRoutine(unit, unawait(decl.init));
      const entity = producer && collectionByRoutine.get(producer.routine.node);
      if (entity && decl.id.type === "Identifier") collections.set(decl.id.name, entity);
    }
    function walk(node: t.Node, visible: ReadonlyMap<string, ErEntity>) {
      // Callback bodies can shadow or replace outer bindings.
      if (/Function|Method/.test(node.type)) return;
      // Mask block bindings before inspecting statements, including uses
      // preceding a lexical declaration. Keep outer evidence after the block.
      const declarations = node.type === "BlockStatement" && node !== routine.node.body ? node.body
        : node.type === "ForStatement" && node.init ? [node.init]
        : node.type === "ForOfStatement" || node.type === "ForInStatement" ? [node.left]
        : node.type === "SwitchStatement" ? node.cases.flatMap(branch => branch.consequent) : [];
      const shadowed = localNames(declarations);
      if (node.type === "CatchClause" && node.param) shadowed.push(...Object.keys(getBindingIdentifiers(node.param)));
      if (shadowed.some(name => visible.has(name))) {
        const scoped = new Map(visible);
        for (const name of shadowed) scoped.delete(name);
        visible = scoped;
      }
      const call = member(node);
      const entity = call?.receiver.type === "Identifier" ? visible.get(call.receiver.name) : undefined;
      if (entity && call?.name && operations.has(call.name)) {
        crud.push({ owner: unit.file.path + ":" + routine.node.start, path: unit.file.path,
          line: line(node), method: call.name, collection: entity.name });
        if (call.name === "aggregate" && call.args[0]?.type === "ArrayExpression") {
          for (const stage of call.args[0].elements) {
            if (stage?.type !== "ObjectExpression") continue;
            const lookup = stage.properties.find(p => p.type === "ObjectProperty" && !p.computed && property(p.key) === "$lookup");
            if (lookup?.type !== "ObjectProperty" || lookup.value.type !== "ObjectExpression") continue;
            const spec = new Map(lookup.value.properties.flatMap(p => p.type === "ObjectProperty" && !p.computed
              ? [[property(p.key), literal(p.value)] as const] : []));
            const target = spec.get("from"), local = spec.get("localField"), foreign = spec.get("foreignField");
            if (!target || !local || !foreign) continue;
            const ref: ErReference = { kind: "lookup", target, fields: [local], targetFields: [foreign],
              site: { file: unit.file.path, line: line(lookup) } };
            entity.references.push(ref);
          }
        }
      }
      for (const key of VISITOR_KEYS[node.type] ?? []) {
        const value = (node as unknown as Record<string, unknown>)[key];
        for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child === "object" && "type" in child) walk(child as t.Node, visible);
      }
    }
    walk(routine.node.body, collections);
  }
  const collectionStem = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");
  for (const entity of entities) for (const field of entity.fields) {
    // A matching identifier field name gives an inferred candidate. String
    // fields require the entire collection name, not just its last word.
    if (!/Ids?$/.test(field.name) || field.name === "_id" ||
        !["ObjectId", "string", "string[]"].includes(field.type ?? "")) continue;
    const stem = collectionStem(field.name.replace(/Ids?$/, ""));
    const candidates = entities.filter(target => target !== entity &&
      (collectionStem(target.name) === stem || field.type === "ObjectId" && collectionStem(target.name.split("_").slice(-1)[0]) === stem) &&
      target.fields.some(key => key.name === "_id" && key.type === "ObjectId"));
    if (candidates.length !== 1 || entity.references.some(ref => ref.fields.includes(field.name))) continue;
    entity.references.push({ kind: "inferred document reference", target: candidates[0].name, fields: [field.name],
      targetFields: ["_id"], many: field.type === "string[]", site: { file: field.file ?? entity.site.file, line: field.line } });
  }
  return { entities, operations: crud };
}
