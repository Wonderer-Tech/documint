import type { WorkspaceFile } from "../types";
import { emptyErFacts, erId, erName, type ErEntity, type ErFacts, type ErKey, type ErReference } from "./erEvidence";

interface Token { text: string; kind: "word" | "quoted" | "string" | "punct"; line: number }
// Scan without retaining literal values or treating commented/string DDL as code.
function tokens(content: string, prisma: boolean): Token[] {
  const list: Token[] = [];
  let i=0, line=1;
  const advance=(end:number)=>{ while(i<end) if(content[i++]==="\n") line++; };
  while(i<content.length) {
    const c=content[i], next=content[i+1], start=i, at=line;
    if (/\s/.test(c)) { advance(i+1); continue; }
    if ((!prisma && (c==="-"&&next==="-" || c==="#")) || (prisma && c==="/"&&next==="/")) {
      const end=content.indexOf("\n",i); advance(end<0?content.length:end); continue;
    }
    if(c==="/"&&next==="*") {
      advance(i+2); let depth=1;
      while(i<content.length&&depth) {
        if(content.startsWith("/*",i)) {depth++;advance(i+2);}
        else if(content.startsWith("*/",i)) {depth--;advance(i+2);}
        else advance(i+1);
      }
      if(depth) throw Error("Unclosed comment");
      continue;
    }
    const dollar=!prisma && c==="$" ? /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(content.slice(i,i+256)) : null;
    if(dollar) {
      const end=content.indexOf(dollar[0],i+dollar[0].length);
      if(end<0) throw Error("Unclosed SQL literal");
      advance(end+dollar[0].length); list.push({text:"",kind:"string",line:at});continue;
    }
    if(c==="'"||c==='"'||!prisma&&(c==="`"||c==="[")) {
      const close=c==="["?"]":c, quoted=!prisma&&c!=="'";
      let value="", closed=false; advance(i+1);
      while(i<content.length) {
        const ch=content[i]; advance(i+1);
        if(ch===close) {
          if(content[i]===close) { if(quoted)value+=close;advance(i+1);continue; }
          closed=true;break;
        }
        if(ch==="\\"&&!quoted&&i<content.length) {advance(i+1);continue;}
        if(quoted)value+=ch;
      }
      if(!closed) throw Error("Unclosed string or identifier");
      list.push({text:quoted?value:"",kind:quoted?"quoted":"string",line:at});continue;
    }
    if(/[\p{L}\p{N}_$]/u.test(c)) {
      advance(i+1);while(i<content.length&&/[\p{L}\p{N}_$]/u.test(content[i]))advance(i+1);
      list.push({text:content.slice(start,i),kind:"word",line:at});continue;
    }
    if(c==="@"&&next==="@") {advance(i+2);list.push({text:"@@",kind:"punct",line:at});continue;}
    advance(i+1);list.push({text:c,kind:"punct",line:at});
  }
  return list;
}
const is=(t:Token|undefined,value:string)=>t?.kind!=="quoted"&&t?.kind!=="string"&&t?.text.toUpperCase()===value.toUpperCase();
const name=(t:Token|undefined,sql=false)=>t&&(t.kind==="word"||t.kind==="quoted") ? erName(sql&&t.kind==="word"?t.text.toLowerCase():t.text) : undefined;
function qualified(ts:Token[],i:number,sql:boolean):{name:string;next:number}|undefined {
  const first=name(ts[i],sql); if(!first)return;
  const parts=[first];i++;
  while(is(ts[i],".")&&name(ts[i+1],sql)){parts.push(name(ts[i+1],sql)!);i+=2;}
  // Quoted dots are ambiguous in unqualified text. Do not invent a namespace.
  if(parts.some(p=>p.includes(".")))return;
  return {name:parts.join("."),next:i};
}
function close(ts:Token[],start:number):number {
  const opening=ts[start]?.text, ending=opening==="("?")":opening==="{"?"}":opening==="["?"]":undefined;
  if(!ending)return -1;
  let depth=0;
  for(let i=start;i<ts.length;i++){if(is(ts[i],opening))depth++;else if(is(ts[i],ending)&&!--depth)return i;}
  return -1;
}
function split(ts:Token[],delimiter:string):Token[][] {
  const result:Token[][]=[];let start=0,depth=0;
  for(let i=0;i<ts.length;i++){
    if(["(","{","["].some(s=>is(ts[i],s)))depth++;
    else if([")","}","]"].some(s=>is(ts[i],s)))depth--;
    else if(depth===0&&is(ts[i],delimiter)){result.push(ts.slice(start,i));start=i+1;}
  }
  result.push(ts.slice(start));return result;
}
function names(ts:Token[],start:number,sql:boolean):string[] {
  const end=close(ts,start); if(end<0)return [];
  const parts=split(ts.slice(start+1,end),",");
  const result=parts.map(p=>p.length===1?name(p[0],sql):undefined);
  return result.every(Boolean)?result as string[]:[];
}
function top(ts:Token[]):number[] {
  let depth=0;const res:number[]=[];
  for(let i=0;i<ts.length;i++){
    if(depth===0)res.push(i);
    if(["(","{","["].some(s=>is(ts[i],s)))depth++;
    if([")","}","]"].some(s=>is(ts[i],s)))depth--;
  }
  return res;
}
function sqlConstraints(ts:Token[],file:string,fields:string[],keys:ErKey[],refs:ErReference[]) {
  const idx=top(ts);
  for(const i of idx) {
    const site={file,line:ts[i].line};
    if(is(ts[i],"PRIMARY")&&is(ts[i+1],"KEY")){
      const cols=fields.length?fields:names(ts,i+2,true);if(cols.length)keys.push({kind:"PK",fields:cols,site});
    } else if(is(ts[i],"UNIQUE")) {
      const cols=fields.length?fields:names(ts,i+1,true);if(cols.length)keys.push({kind:"UNIQUE",fields:cols,site});
    } else if(is(ts[i],"REFERENCES")) {
      const target=qualified(ts,i+1,true);if(!target)continue;
      const fk=idx.find(j=>j<i&&is(ts[j],"FOREIGN")&&is(ts[j+1],"KEY"));
      const cols=fields.length?fields:fk===undefined?[]:names(ts,fk+2,true);
      if(cols.length)refs.push({fields:cols,target:target.name,targetFields:is(ts[target.next],"(")?names(ts,target.next,true):[],site,kind:"foreign key",implicitTargetKey:!is(ts[target.next],"(")});
    }
  }
}
function sqlFacts(file:WorkspaceFile):ErFacts {
  const result=emptyErFacts(),ts=tokens(file.content,false);
  for(const statement of split(ts,";")){
    let i=0;
    if(is(statement[i],"CREATE")){
      i++;if(is(statement[i],"TEMP")||is(statement[i],"TEMPORARY")||is(statement[i],"UNLOGGED"))i++;
      if(!is(statement[i++],"TABLE"))continue;
      if(is(statement[i],"IF")&&is(statement[i+1],"NOT")&&is(statement[i+2],"EXISTS"))i+=3;
      const table=qualified(statement,i,true);if(!table||!is(statement[table.next],"("))continue;
      const end=close(statement,table.next);if(end<0)continue;
      const site={file:file.path,line:statement[0].line};
      const entity:ErEntity={id:erId("SQL",file.path,site.line,table.name),name:table.name,format:"SQL",site,fields:[],keys:[],references:[]};
      for(let part of split(statement.slice(table.next+1,end),",")){
        if(!part.length)continue;
        if(is(part[0],"CONSTRAINT"))part=part.slice(2);
        if(["PRIMARY","FOREIGN","UNIQUE","CHECK","KEY","INDEX","EXCLUDE","LIKE"].some(s=>is(part[0],s))){
          sqlConstraints(part,file.path,[],entity.keys,entity.references);continue;
        }
        const col=name(part[0],true);if(!col)continue;
        const idx=top(part);
        const constraint=idx.find(j=>j>0&&["CONSTRAINT","NOT","NULL","PRIMARY","UNIQUE","REFERENCES","CHECK","DEFAULT","GENERATED","COLLATE","AUTO_INCREMENT","COMMENT"].some(s=>is(part[j],s)))??part.length;
        // Preserve structural type tokens, not default expressions or enum literal values.
        const type=part.slice(1,constraint).filter(t=>t.kind==="word"||t.kind==="quoted"||["(",")",","].includes(t.text)).map(t=>t.text).join(" ").slice(0,120);
        const notNull=idx.some(j=>j>=constraint&&is(part[j],"NOT")&&is(part[j+1],"NULL"));
        const explicitNull=idx.some(j=>j>=constraint&&is(part[j],"NULL")&&!is(part[j-1],"NOT")&&!is(part[j-1],"DEFAULT"));
        entity.fields.push({name:col,type:type||undefined,line:part[0].line,nullable:notNull?false:explicitNull?true:undefined});
        sqlConstraints(part.slice(constraint),file.path,[col],entity.keys,entity.references);
      }
      result.entities.push(entity);
    } else if(is(statement[0],"ALTER")&&is(statement[1],"TABLE")){
      const table=qualified(statement,is(statement[2],"ONLY")?3:2,true);if(!table)continue;
      const keys:ErKey[]=[],references:ErReference[]=[];
      for(const part of split(statement.slice(table.next),",")) {
        if(is(part[0],"ADD")&&(["CONSTRAINT","PRIMARY","FOREIGN","UNIQUE"].some(s=>is(part[1],s)))) sqlConstraints(part.slice(1),file.path,[],keys,references);
        else result.limitations.push({file:file.path,line:part[0]?.line??statement[0].line});
      }
      if(keys.length||references.length)result.alters.push({table:table.name,keys,references});
    } else if(is(statement[0],"DROP")&&is(statement[1],"TABLE")||is(statement[0],"RENAME")&&is(statement[1],"TABLE"))result.limitations.push({file:file.path,line:statement[0].line});
  }
  return result;
}
function prismaFacts(file:WorkspaceFile):ErFacts {
  const result=emptyErFacts(),ts=tokens(file.content,true);
  for(let i=0;i<ts.length;i++) {
    if(!is(ts[i],"model")||!name(ts[i+1])||!is(ts[i+2],"{"))continue;
    const end=close(ts,i+2);if(end<0)continue;
    const model=name(ts[i+1])!,site={file:file.path,line:ts[i].line};
    const entity:ErEntity={id:erId("Prisma",file.path,site.line,model),name:model,format:"Prisma",site,fields:[],keys:[],references:[]};
    const body=ts.slice(i+3,end);let start=0;
    // Prisma fields and model attributes are line declarations; nested
    // attribute argument lists may span physical lines.
    const starts=top(body).filter(j=>j===0||body[j].line>body[j-1].line);
    for(const stop of [...starts.slice(1),body.length]){
      const part=body.slice(start,stop);start=stop;if(!part.length)continue;
      const at={file:file.path,line:part[0].line};
      if(is(part[0],"@@")){
        const key=is(part[1],"id")?"PK":is(part[1],"unique")?"UNIQUE":undefined;
        if(key){const fields=names(part,3,false);if(fields.length)entity.keys.push({kind:key,fields,site:at});}
        continue;
      }
      const field=name(part[0]),target=name(part[1]);if(!field||!target)continue;
      const many=is(part[2],"[")&&is(part[3],"]"), nullable=is(part[2],"?");
      entity.fields.push({name:field,type:target+(many?"[]":""),nullable,line:at.line});
      for(const j of top(part)){
        if(!is(part[j],"@"))continue;
        const kind=is(part[j+1],"id")?"PK":is(part[j+1],"unique")?"UNIQUE":undefined;
        if(kind)entity.keys.push({kind,fields:[field],site:at});
        if(is(part[j+1],"relation")&&is(part[j+2],"(")){
          const args=split(part.slice(j+3,close(part,j+2)),",");
          const fields=args.find(a=>is(a[0],"fields")&&is(a[1],":"));
          const references=args.find(a=>is(a[0],"references")&&is(a[1],":"));
          const cols=fields?names(fields,2,false):[],targetFields=references?names(references,2,false):[];
          if(cols.length&&targetFields.length)entity.references.push({kind:"foreign key",fields:cols,target,targetFields,site:at,many});
        }
      }
      // Keep inverse/implicit relations as navigation evidence only after model
      // type resolution. Scalars and enums do not become edges.
      if(!entity.references.some(r=>r.site.line===at.line))entity.references.push({kind:"relation",fields:[field],target,targetFields:[],site:at,many});
    }
    result.entities.push(entity);i=end;
  }
  return result;
}
export function extractErDeclarations(file:WorkspaceFile):ErFacts {
  if(/\.sql$/i.test(file.path))return sqlFacts(file);
  if(/\.prisma$/i.test(file.path))return prismaFacts(file);
  return emptyErFacts();
}
