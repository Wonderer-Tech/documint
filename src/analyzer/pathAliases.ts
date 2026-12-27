import {posix} from "node:path";
import {parse, type ParseError} from "jsonc-parser/lib/esm/main.js";
import {relativeModulePath} from "./jsModuleResolution";
import type {WorkspaceFile} from "../types";

type Config = {base?:string; paths?:Record<string, unknown>; root:string};
export function aliasResolver(files: WorkspaceFile[], paths: Set<string>) {
  const configs = new Map<string,Config>();
  const input = new Map(files.map(f=>[f.path.replace(/\\/g,"/"),f.content]));
  function read(name:string, seen=new Set<string>()):Config|undefined {
    if(seen.size>20 || seen.has(name) || !input.has(name))return;
    seen.add(name);
    const errors: ParseError[]=[];
    const config=parse(input.get(name)!,errors,{allowTrailingComma:true});
    if(errors.length || !config)return;
    const dir=posix.dirname(name);
    const parent=typeof config.extends==="string" && config.extends.startsWith(".")
      ? read(posix.join(dir,config.extends.replace(/(\.json)?$/, ".json")),seen):undefined;
    const options=config.compilerOptions;
    const base=typeof options?.baseUrl==="string"?posix.join(dir,options.baseUrl):parent?.base;
    return {base,paths:options?.paths??parent?.paths,root:options?.paths?base??dir:parent?.root??dir};
  }
  for(const name of input.keys())if(/(^|\/)(ts|js)config\.json$/.test(name)){
    const dir=posix.dirname(name), config=read(name);
    if(config && (!configs.has(dir)||name.endsWith("tsconfig.json")))configs.set(dir,config);
  }
  return (path:string, source:string) => {
    if(source.startsWith(".")||source.startsWith("/")||source.includes(":"))return;
    let dir=posix.dirname(path);
    while(!configs.has(dir)&&dir!==posix.dirname(dir))dir=posix.dirname(dir);
    const config=configs.get(dir);
    const match=(base:string)=>{
      if(base.startsWith("../")||base.startsWith("/"))return;
      return relativeModulePath("root.ts","./"+base,paths,paths);
    };
    const patterns=Object.keys(config?.paths??{}).sort((a,b)=>b.split("*")[0].length-a.split("*")[0].length);
    for(const key of patterns){
      const [prefix,suffix]=key.split("*");
      if(suffix===undefined?key!==source:!source.startsWith(prefix)||!source.endsWith(suffix)||source.length<prefix.length+suffix.length)continue;
      const values=config!.paths![key];
      if(Array.isArray(values))for(const value of values){
        if(typeof value!=="string"||posix.isAbsolute(value))continue;
        const to=match(posix.join(config!.root,value.replace("*",()=>source.slice(prefix.length,source.length-(suffix?.length??0)))));
        if(to)return to;
      }
      return;
    }
    if(config?.base!==undefined)return match(posix.join(config.base,source));
    if(!config && source.startsWith("@/")){
      const found=[match("src/"+source.slice(2)),match(source.slice(2))].filter(Boolean);
      if(found.length===1)return found[0];
    }
  };
}
