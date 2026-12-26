import { ComplexityAccumulator,collectComplexityMetrics,notApplicableComplexity,unavailableComplexity,safeRoutineName,type ComplexityFacts } from "./complexity";
interface Token { text:string; line:number; body?:string; bodyLine?:number; endLine?:number }
// PostgreSQL dollar-quoted PL/pgSQL routines only. Lex quoted payloads and
// comments as opaque tokens, including nested block comments.
function lex(source:string,startLine=1):Token[]{
  const result:Token[]=[];let i=0,line=startLine;
  const advance=(end:number)=>{while(i<end)if(source[i++]==="\n")line++;};
  while(i<source.length){
    const c=source[i],start=i,at=line;
    if(/\s/.test(c)){advance(i+1);continue;}
    if(source.startsWith("--",i)){const end=source.indexOf("\n",i);advance(end<0?source.length:end);continue;}
    if(source.startsWith("/*",i)){advance(i+2);let depth=1;while(i<source.length&&depth){
      if(source.startsWith("/*",i)){depth++;advance(i+2);}else if(source.startsWith("*/",i)){depth--;advance(i+2);}else advance(i+1);
    }if(depth)throw Error("Unclosed comment");continue;}
    if(c==="'"||c==='"'){
      advance(i+1);let closed=false;while(i<source.length){
        if(source[i]===c){advance(i+1);if(source[i]===c){advance(i+1);continue;}closed=true;break;}
        if(source[i]==="\\"&&c==="'"&&i+1<source.length)advance(i+2);else advance(i+1);
      }if(!closed)throw Error("Unclosed SQL literal");result.push({text:"<literal>",line:at});continue;
    }
    if(c==="$"){
      const tag=/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(source.slice(i,i+256))?.[0];
      if(tag){const from=i+tag.length,end=source.indexOf(tag,from);if(end<0)throw Error("Unclosed dollar quote");
        const body=source.slice(from,end);advance(end+tag.length);result.push({text:"<body>",line:at,body,bodyLine:at,endLine:line});continue;}
    }
    if(/[A-Za-z0-9_$]/.test(c)){advance(i+1);while(i<source.length&&/[A-Za-z0-9_$]/.test(source[i]))advance(i+1);
      result.push({text:source.slice(start,i),line:at});continue;}
    result.push({text:c,line:at});advance(i+1);
  }
  return result;
}
const word=(t:Token|undefined)=>t?.text.toUpperCase()??"";
function bodyMetrics(name:string,start:number,end:number,body:Token):ComplexityAccumulator|undefined{
  const tokens=lex(body.body!,body.bodyLine),acc=new ComplexityAccumulator(name,"routine",start,1,end);
  // Recognize only balanced PL/pgSQL control blocks. Statement-start IF and
  // loops distinguish control from SQL query clauses; CASE may be expression
  // or procedural. SQL boolean expressions are not assumed to short-circuit.
  const stack:("block"|"if"|"loop"|"case")[]=[];
  let startStatement=true,loopHeader=false,exception=false,hasBlock=false;
  const depth=()=>stack.filter(s=>s!=="block").length;
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i],w=word(t),next=word(tokens[i+1]);
    if(w==="BEGIN"&&startStatement){stack.push("block");hasBlock=true;startStatement=true;continue;}
    if(w==="DECLARE"&&stack.length===0){startStatement=true;continue;}
    if(w==="END"){
      const expected=next==="IF"?"if":next==="LOOP"?"loop":next==="CASE"?"case":undefined;
      const top=stack.pop();if(!top||expected&&top!==expected||!expected&&(top==="if"||top==="loop"))return;
      if(expected)i++;
      startStatement=false;exception=false;continue;
    }
    if(w==="IF"&&startStatement){stack.push("if");acc.add("branch",t.line);acc.depth(depth());startStatement=false;continue;}
    if(w==="ELSIF"&&stack[stack.length-1]==="if"){acc.add("branch",t.line);startStatement=false;continue;}
    if((w==="FOR"||w==="FOREACH"||w==="WHILE")&&startStatement){stack.push("loop");loopHeader=true;acc.add("loop",t.line);acc.depth(depth());startStatement=false;continue;}
    if(w==="LOOP"&&(startStatement||loopHeader)){if(!loopHeader){stack.push("loop");acc.add("loop",t.line);acc.depth(depth());}loopHeader=false;startStatement=true;continue;}
    if(w==="CASE"){stack.push("case");acc.depth(depth());startStatement=false;continue;}
    if(w==="EXCEPTION"&&stack[stack.length-1]==="block"){exception=true;startStatement=true;continue;}
    if(w==="WHEN"&&stack[stack.length-1]==="case"){acc.add("case",t.line);startStatement=false;continue;}
    if(w==="WHEN"&&exception&&stack[stack.length-1]==="block"){acc.add("catch",t.line);acc.depth(depth()+1);startStatement=false;continue;}
    if((w==="EXIT"||w==="CONTINUE")&&startStatement){
      // Conditional loop transfers have their own explicit decision.
      let j=i+1;while(j<tokens.length&&word(tokens[j])!==";"){if(word(tokens[j])==="WHEN"){acc.add("branch",tokens[j].line);break;}j++;}
    }
    startStatement=w===";"||w==="THEN"||w==="ELSE";
  }
  return hasBlock&&!stack.length&&!loopHeader?acc:undefined;
}
export function analyzeSqlComplexity(content:string):ComplexityFacts{
  try{
    const tokens=lex(content),all:ComplexityAccumulator[]=[];let unsupported=0,candidates=0;
    for(let i=0;i<tokens.length;i++){
      if(word(tokens[i])!=="CREATE")continue;
      let j=i+1;if(word(tokens[j])==="OR"&&word(tokens[j+1])==="REPLACE")j+=2;
      if(!["FUNCTION","PROCEDURE"].includes(word(tokens[j])))continue;
      candidates++;const raw=tokens[j+1]?.text;let name=safeRoutineName(raw);
      if(word(tokens[j+2])==="."&&tokens[j+3])name=safeRoutineName(raw+"."+tokens[j+3].text);
      let stop=j+1;while(stop<tokens.length&&word(tokens[stop])!==";")stop++;
      const part=tokens.slice(j+1,stop);
      const body=part.find((t,k)=>t.body!==undefined&&word(part[k-1])==="AS");
      const plpgsql=part.some((t,k)=>word(t)==="LANGUAGE"&&word(part[k+1])==="PLPGSQL");
      if(body&&plpgsql){const end=Math.max(part[part.length-1]?.line??body.line,body.endLine??body.line);const acc=bodyMetrics(name,tokens[i].line,end,body);if(acc)all.push(acc);else unsupported++;}
      else unsupported++;
      i=stop;
    }
    if(!candidates)return notApplicableComplexity("Declarative SQL; no procedural metric.");
    if(!all.length)return unavailableComplexity("No balanced, supported dollar-quoted PL/pgSQL routine.");
    const facts=collectComplexityMetrics("PL/pgSQL control-token estimate",all);
    if(unsupported)facts.reason=unsupported+" procedural declaration(s) not measured.";
    return facts;
  }catch{return unavailableComplexity("Incomplete SQL lexical structure.");}
}
