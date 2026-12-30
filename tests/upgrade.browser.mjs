import {createRequire} from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
const load=createRequire(import.meta.url);

export async function checkUpgradeBrowser(){
 const {build}=load("esbuild"),{chromium}=load("playwright-core");
 const source=await build({stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
 import {createRoot} from "react-dom/client";
 import Assessments from "./src/app/student/assessments/page";
 import Curriculum from "./src/app/student-admin/assessments/Curriculum";
 import Mentor from "./src/app/MentorWorkspace";
 import Lock from "./src/app/student/placement/PlacementLock";
 const path=location.pathname;
 createRoot(document.getElementById("root")).render(path==="/student/assessments"?<Assessments/>:path==="/student-admin/assessments"?<Curriculum legacy={()=>{}}/>:path==="/student/mentor"?<Mentor admin={false}/>:path==="/student-admin/mentor"?<Mentor admin/>:<Lock/>);`},bundle:true,write:false,jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'},plugins:[{name:"next-test",setup(b){b.onResolve({filter:/^next\/(link|navigation)$/},a=>({path:a.path,namespace:"mock-next"}));b.onLoad({filter:/.*/,namespace:"mock-next"},()=>({loader:"tsx",resolveDir:process.cwd(),contents:'export const useParams=()=>({id:"id"}); export const useRouter=()=>({push(){},replace(){}}); export default function Link({href,children,...p}){return <a href={href} {...p}>{children}</a>}'}))}}]});
 const app=source.outputFiles[0].text;
 const css=await load("postcss")([load("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css"),{from:"src/app/globals.css"});
 const browser=await chromium.launch({channel:"msedge",headless:true});
 const errors=[];
 const id="0123456789abcdef01234567";
 const thread={_id:id,name:"Asha Student",internId:"CN-INT-ABC",domain:"Web Development",plan:"ONE_MONTH",start:new Date(Date.now()-86400000).toISOString(),end:new Date(Date.now()+20*86400000).toISOString(),days:30,currentDay:2,seq:1,studentUnread:0,adminUnread:1,resolved:false,waiting:true};
 try{
  for(const width of [1280,390]) for(const path of ["/student/assessments","/student-admin/assessments","/student/mentor","/student-admin/mentor","/student/placement"]){
   const page=await browser.newPage({viewport:{width,height:820}});page.setDefaultTimeout(10000);page.on("dialog",d=>void d.accept());page.on("pageerror",e=>errors.push(e.message));
   let sent=0;
   await page.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!=="http://localhost:3000")return route.abort();
    if(url.pathname.startsWith("/api/")){
     let data;
     if(url.pathname==="/api/student/assessments")data=req.method()==="GET"?{domain:thread.domain,count:6,rows:Array.from({length:6},(_,i)=>({number:i+1,title:"Assessment "+(i+1),opens:new Date(Date.now()+i*86400000).toISOString(),status:i===0?"available":"locked"}))}:{number:1,title:"Assessment 1",expires:Date.now()+900000,revision:0,questions:Array.from({length:30},(_,i)=>({prompt:"Question "+(i+1),options:["A","B","C","D"]})),answers:Array(30).fill(-1)};
     else if(url.pathname==="/api/student-admin/assessments/curriculum")data={domains:[{name:thread.domain,max:36}],total:1,rows:[],drafts:0,published:1,completed:0,publish:true,review:true};
     else if(url.pathname==="/api/student-admin/mentor")data=url.searchParams.has("id")?{active:true,mentor:"CyberNet Mentor",thread,messages:[{seq:1,admin:false,author:thread.name,text:"Can you help with the task?",sent:new Date().toISOString()}],more:false}:url.searchParams.get("view")==="summary"?{unread:1,conversations:1}:{stats:{total:1,unread:1,unreadConversations:1,active:1,resolved:0},domains:[thread.domain],plans:[thread.plan],rows:[{...thread,avatar:null,lastMessage:"Can you help with the task?",lastMessageAt:new Date().toISOString(),lastMessageAdmin:false}],count:1,page:1,limit:20,totalPages:1};
     else if(url.pathname==="/api/student/mentor"){if(req.method()==="POST")sent++;data=url.searchParams.get("view")==="summary"?{unread:0}:{active:true,mentor:"CyberNet Mentor",thread:null,messages:[],more:false}}
     else data={};
     return route.fulfill({json:{success:true,data,now:Date.now()}});
    }
    return route.fulfill({contentType:"text/html",body:'<!doctype html><meta name="viewport" content="width=device-width"><style>'+css.css+'</style><div id="root"></div><script src="/bundle.js"></script>'});
   });
   await page.route("**/bundle.js",r=>r.fulfill({contentType:"application/javascript",body:app}));
   await page.goto("http://localhost:3000"+path);
   if(path==="/student/assessments"){
    await page.getByRole("heading",{name:"Assessments"}).waitFor();await page.getByRole("button",{name:/Start assessment/}).click();await page.getByRole("dialog").waitFor();
   }else if(path==="/student-admin/assessments"){
    await page.getByRole("heading",{name:"Assessments"}).waitFor();await page.getByRole("button",{name:"Library",exact:true}).click();await page.getByText("No records found.").waitFor();await page.getByRole("button",{name:"Create",exact:true}).click();await page.getByLabel("Main Admin domain").selectOption(thread.domain);await page.getByRole("textbox",{name:"Assessment title"}).fill("Browser draft");await page.getByRole("button",{name:"Save draft",exact:true}).click();await page.getByRole("button",{name:"Library",exact:true}).waitFor();
   }else if(path==="/student-admin/mentor"){
    await page.getByText(thread.internId).waitFor();await page.getByText(thread.name,{exact:true}).first().click();await page.getByText("Can you help with the task?",{exact:true}).waitFor();
   }else if(path==="/student/mentor"){
    await page.getByRole("heading",{name:"CyberNet Mentor"}).waitFor();await page.getByRole("textbox",{name:"Message"}).fill("Need help with assessment");await page.getByRole("button",{name:/Send/}).click();await page.waitForTimeout(50);assert.equal(sent,1);
   }else await page.getByText("Coming Soon",{exact:true}).waitFor();
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(overflow,false,path+" horizontal overflow at "+width);
   await page.close();
  }
 }finally{await browser.close()}
 assert.deepEqual(errors,[]);
}
