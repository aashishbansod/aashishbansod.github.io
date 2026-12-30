import {createRequire} from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const load=createRequire(import.meta.url);

export async function checkCoding({id,invoke,domain,pdfUpload}){
  fs.mkdirSync(load("node:os").tmpdir()+"/cybernet-qa",{recursive:true});
  const {build}=load("esbuild");
  const common={format:"esm",bundle:true,write:false,outdir:"out",minify:true};
  const app=await build({...common,stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
    import {createRoot} from "react-dom/client";
    import Admin from "./src/app/student-admin/coding/page";
    import Problem from "./src/app/student/coding/[id]/page";
    import {runBrowserCoding} from "./src/lib/coding-runtime";
    window.run=runBrowserCoding;
    createRoot(document.getElementById("root")).render(location.pathname.includes("student-admin")?<Admin/>:<Problem/>);
  `},jsx:"automatic",loader:{".ttf":"dataurl"},define:{"process.env.NODE_ENV":'"production"'},
  plugins:[{name:"navigation",setup(builder){
    builder.onResolve({filter:/^next\/(navigation|link)$/},args=>({path:args.path,namespace:"test"}));
    builder.onLoad({filter:/.*/,namespace:"test"},()=>({resolveDir:process.cwd(),loader:"tsx",contents:`
      export const useParams=()=>({id:location.pathname.split("/").pop()});
      export default function Link({href,children}){return <a href={href}>{children}</a>}`}));
  }}]});
  const workers=await build({...common,entryPoints:["src/lib/coding.worker.ts","node_modules/monaco-editor/esm/vs/editor/editor.worker.js","node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js"]});
  const script=app.outputFiles.find(file=>file.path.endsWith(".js")).text;
  const css=await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css"),{from:"src/app/globals.css"});
  const styles=css.css+(app.outputFiles.find(f=>f.path.endsWith(".css"))?.text||"");
  const browser=await load("playwright-core").chromium.launch({channel:"msedge",headless:true});
  try{
    for(const width of [1280,390]){
      const page=await browser.newPage({viewport:{width,height:850}});
      page.setDefaultTimeout(18000);
      const errors=[];
      const origin="http://localhost:3000";
      page.on("pageerror",err=>errors.push(err.message));
      await page.route("**/*",async route=>{
        const request=route.request(),url=new URL(request.url());
        if(url.origin!==origin){errors.push("Unexpected network access");return route.abort()}
        if(url.pathname==="/app.js")return route.fulfill({contentType:"application/javascript",body:script});
        if(url.pathname.endsWith("pdf.worker.min.mjs"))return route.fulfill({contentType:"application/javascript",path:"node_modules/pdfjs-dist/build/pdf.worker.min.mjs"});
        const worker=workers.outputFiles.find(f=>url.pathname.replace(".ts",".js").endsWith("/"+f.path.split(/[\\/]/).pop()));
        if(worker)return route.fulfill({contentType:"application/javascript",body:worker.text});
        if(url.pathname.startsWith("/api/")){
          try{
            const body=request.postDataJSON()??undefined;
            const data=await invoke(url.pathname.includes("student-admin"),url.search,body,request.method(),body?.action==="create-question"?201:200);
            if(typeof data==="string")return route.fulfill({contentType:"application/pdf",body:Buffer.from(data,"base64")});
            return route.fulfill({json:{success:true,data}});
          }catch(err){errors.push(err.message);return route.abort()}
        }
        return route.fulfill({contentType:"text/html",body:'<!doctype html><meta name="viewport" content="width=device-width"><style>'+styles+'</style><div id="root"></div><script type="module" src="/app.js"></script>'});
      });
      const button=name=>page.getByRole("button",{name,exact:true});
      try{
        await page.goto(origin+"/student-admin/coding");
        await button("Create").click();
        await page.getByRole("combobox",{name:"Domain"}).selectOption(domain);
        await page.getByRole("combobox",{name:"Language"}).selectOption("JavaScript");
        await page.getByRole("spinbutton").fill(width===1280?"4":"5");
        await page.locator('input[type="file"]').setInputFiles({name:"Array-sorting.pdf",mimeType:"application/pdf",buffer:Buffer.from(pdfUpload.contentBase64,"base64")});
        await button("Preview PDF").click();
        await button("Next").click();
        await button("Save draft").click();
        await page.getByText("Draft saved.",{exact:true}).waitFor();
        await page.getByText("Array sorting",{exact:true}).first().waitFor();
        await page.screenshot({path:load("node:os").tmpdir()+"/cybernet-qa/coding-admin"+width+".png"});
        await button("View Problem PDF").first().click();
        await button("Zoom in").click();
        await button("Zoom in").locator("..").filter({hasText:"125%"}).waitFor();
        await page.goto(origin+"/student/coding/"+id);
        await page.getByText("Draft restored",{exact:true}).waitFor();
        await button("View Problem PDF").click();
        await button("Next").click();
        await page.getByText("2 / 2",{exact:true}).waitFor();
        await button("Run Code").click();
        await page.getByText("Execution completed",{exact:true}).waitFor();
        assert.equal(await page.locator("pre").filter({hasText:"42"}).count()>0,true);
        if(width===1280){
          const run=(sourceCode,language="JavaScript")=>page.evaluate(options=>window.run(options),{sourceCode,language,timeoutMs:500,memoryLimitMb:32});
          assert.equal((await run("const x: number=6;console.log(x*7)","TypeScript")).stdout.trim(),"42");
          assert.equal((await run("console.log(typeof fetch,typeof document,typeof process)")).stdout.trim(),"undefined undefined undefined");
          assert.equal((await run("while(true){}")).verdict,"time-limit");
          assert.ok((await run('console.log("a".repeat(30000))')).stdout.length<=20000);
        }
        await page.screenshot({path:load("node:os").tmpdir()+"/cybernet-qa/coding-student"+width+".png"});
        assert.deepEqual(errors,[]);
      }catch(error){throw new Error(width+" "+errors.join(" ")+" "+(await page.locator("body").innerText()).slice(0,850),{cause:error});}
      await page.close();
    }
  }finally{await browser.close()}
}
