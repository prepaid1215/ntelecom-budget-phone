import fs from "node:fs";
import path from "node:path";
import rawSite from "../src/data/site.json" with { type: "json" };
import pages from "../src/data/generated-pages.json" with { type: "json" };
import postpaidGuides from "../src/data/a-postpaid-landings.json" with { type: "json" };
import lastmodLedger from "../src/data/seo-lastmod.json" with { type: "json" };
import { buildExperimentRegistry, experimentSitemapEntries } from "../src/lib/seo-experiments/registry.js";

const root=path.resolve("dist");
const productionReady=process.env.PRODUCTION_READY==="true" ? true : process.env.PRODUCTION_READY==="false" ? false : rawSite.productionReady;
const expectedOrigin=new URL(process.env.SITE_URL?.trim() || rawSite.siteUrl);
expectedOrigin.pathname="/";
expectedOrigin.search="";
expectedOrigin.hash="";
const baseValue=String(process.env.BASE_PATH || "/").trim().replace(/^\/+|\/+$/g,"");
const basePrefix=baseValue ? "/"+baseValue : "";
const withBase=value=>basePrefix+(value.startsWith("/") ? value : "/"+value);

const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const full=path.join(dir,entry.name);
  return entry.isDirectory()?walk(full):[full];
});
const htmlFiles=walk(root).filter(file=>file.endsWith(".html"));
const routeFor=file=>{
  const relative=path.relative(root,file).split(path.sep).join("/");
  if(relative==="index.html") return "/";
  if(relative==="404.html") return "/404/";
  return "/"+relative.replace(/index\.html$/,"");
};
const dedicatedSections=[
  {path:"/선불폰/",effectiveIndex:"index",pageType:"hub",priority:"P0"},
  {path:"/알뜰폰/",effectiveIndex:"index",pageType:"hub",priority:"P0"},
  {path:"/guides/",effectiveIndex:"index",pageType:"hub",priority:"P1"},
  {path:"/start/",effectiveIndex:"noindex",pageType:"conversion",priority:"P0"},
  {path:"/lp/contract-end/",effectiveIndex:"noindex",pageType:"conversion",priority:"P0"}
];
// SEO experiments A/C: every emitted route with its gate decision (src/lib/seo-experiments/registry.js).
const experimentRegistry=buildExperimentRegistry();
const experimentPages=experimentRegistry.pages;
const pageByPath=new Map([...pages,...postpaidGuides,...dedicatedSections,...experimentPages].map(page=>[page.path,page]));
const builtRoutes=new Set(htmlFiles.map(routeFor));
const errors=[];
const titles=new Map();
const canonicals=new Map();
const recordDuplicate=(map,value,route,label)=>{
  const previous=map.get(value);
  if(previous) errors.push(label+" 중복: "+previous+", "+route);
  else map.set(value,route);
};
const attr=(html,pattern)=>html.match(pattern)?.[1] || "";

for(const file of htmlFiles){
  const html=fs.readFileSync(file,"utf8");
  const route=routeFor(file);
  const source=pageByPath.get(route);
  if(!source && route!=="/404/") errors.push("페이지 맵에 없는 HTML: "+route);

  const title=attr(html,/<title>([\s\S]*?)<\/title>/i);
  const description=attr(html,/<meta name="description" content="([^"]+)"/i);
  const robots=attr(html,/<meta name="robots" content="([^"]+)"/i);
  const googlebot=attr(html,/<meta name="googlebot" content="([^"]+)"/i);
  const canonical=attr(html,/<link rel="canonical" href="([^"]+)"/i);
  const hreflang=attr(html,/<link rel="alternate" hreflang="ko-KR" href="([^"]+)"/i);
  const expectedCanonical=new URL(withBase(route),expectedOrigin).toString();
  const expectedRobots=productionReady && source?.effectiveIndex==="index" ? "index,follow" : "noindex,follow";

  if(!title) errors.push("title 없음: "+route);
  if(!description) errors.push("description 없음: "+route);
  if([...title].length>40) errors.push("네이버 권장 title 40자 초과: "+route+" ("+[...title].length+")");
  if([...description].length>80) errors.push("네이버 권장 description 80자 초과: "+route+" ("+[...description].length+")");
  if(canonical!==expectedCanonical) errors.push("canonical 오류: "+route+" -> "+canonical);
  if(hreflang!==canonical) errors.push("hreflang 오류: "+route);
  if(robots!==expectedRobots) errors.push("robots 오류: "+route+" -> "+robots);
  if(googlebot!==robots) errors.push("googlebot 불일치: "+route);
  if((html.match(/<h1\b/gi)||[]).length!==1) errors.push("h1 개수 오류: "+route);
  for(const required of ['property="og:title"','property="og:description"','property="og:url"','property="og:image"','name="twitter:card"']){
    if(!html.includes(required)) errors.push("공유 메타 없음("+required+"): "+route);
  }
  const schemaText=attr(html,/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  try{
    const schema=JSON.parse(schemaText);
    if(!Array.isArray(schema["@graph"]) || !schema["@graph"].some(item=>item["@type"]==="WebPage")) throw new Error("WebPage 없음");
  }catch(error){
    errors.push("구조화 데이터 오류: "+route+" ("+error.message+")");
  }
  for(const tag of html.match(/<img\b[^>]*>/gi)||[]){
    if(!/\salt=/.test(tag)) errors.push("이미지 alt 없음: "+route);
    if(!/\swidth=/.test(tag) || !/\sheight=/.test(tag)) errors.push("이미지 크기 없음: "+route);
  }
  for(const href of html.matchAll(/href="([^"]+)"/gi)){
    const value=href[1];
    if(!value.startsWith("/") || value.startsWith("//")) continue;
    const clean=value.split(/[?#]/)[0];
    if(basePrefix && clean!==basePrefix && !clean.startsWith(basePrefix+"/")){
      errors.push("base 경로 누락: "+route+" -> "+value);
      continue;
    }
    const local=basePrefix ? (clean.slice(basePrefix.length) || "/") : clean;
    if(local.startsWith("/images/") || local.startsWith("/_astro/") || local==="/favicon.svg") continue;
    const normalized=local.endsWith("/") ? local : local+"/";
    if(!builtRoutes.has(normalized)) errors.push("깨진 내부 링크: "+route+" -> "+value);
  }
  recordDuplicate(titles,title,route,"title");
  recordDuplicate(canonicals,canonical,route,"canonical");
}

if(htmlFiles.length!==pages.length+postpaidGuides.length+dedicatedSections.length+experimentPages.length+1 || !builtRoutes.has("/404/")) errors.push("HTML 수 "+htmlFiles.length+", 페이지 맵 "+pages.length+" + "+dedicatedSections.length+" 독립 섹션 + 실험 "+experimentPages.length+" + 404");
const robotsText=fs.readFileSync(path.join(root,"robots.txt"),"utf8");
const sitemapText=fs.readFileSync(path.join(root,"sitemap.xml"),"utf8");
const sitemapUrls=(sitemapText.match(/<url>/g)||[]).length;
const experimentLocations=experimentSitemapEntries().map(entry=>entry.loc);
const expectedSitemapUrls=productionReady ? [...pages,...postpaidGuides,...dedicatedSections].filter(page=>page.effectiveIndex==="index").length+experimentLocations.length : 0;
if(!sitemapText.includes("<urlset") || sitemapText.includes("<sitemapindex") || sitemapText.includes("<sitemap>")) errors.push("sitemap.xml은 URL을 직접 담는 단일 urlset이어야 합니다");
// Only dates backed by the persisted revision ledger may appear in this sitemap.
if(lastmodLedger.schemaVersion!==1) errors.push("SEO lastmod ledger schema 오류");
for(const match of sitemapText.matchAll(/<url><loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g)){
  const loc=match[1].replace(/&amp;/g,"&");
  const pathname=decodeURI(new URL(loc).pathname);
  const route=basePrefix && pathname.startsWith(basePrefix+"/") ? pathname.slice(basePrefix.length) : pathname;
  const expected=lastmodLedger.entries?.[route]?.lastmod||null;
  const actual=[...match[2].matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map(x=>x[1]);
  if(actual.length>1 || (expected ? actual.length!==1 || actual[0]!==expected : actual.length!==0)) errors.push("lastmod 이력 불일치: "+route);
  if(expected && (!/^\d{4}-\d{2}-\d{2}$/.test(expected) || expected>new Date().toISOString().slice(0,10))) errors.push("lastmod 날짜 오류: "+route);
}
if(sitemapUrls!==expectedSitemapUrls) errors.push("sitemap URL 수 "+sitemapUrls+", 기대값 "+expectedSitemapUrls);
const sitemapLocations=[...sitemapText.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match=>match[1]);
const expectedLocations=productionReady ? [...[...pages,...postpaidGuides,...dedicatedSections].filter(page=>page.effectiveIndex==="index").map(page=>new URL(withBase(page.path),expectedOrigin).toString()),...experimentLocations] : [];
if(new Set(sitemapLocations).size!==sitemapLocations.length) errors.push("sitemap URL 중복");
if(sitemapLocations.length!==expectedLocations.length || expectedLocations.some(location=>!sitemapLocations.includes(location))) errors.push("sitemap URL이 색인 대상 페이지와 일치하지 않습니다");
if(productionReady){
  if(!robotsText.includes("Allow: /") || !robotsText.includes("Sitemap:")) errors.push("운영 robots.txt 오류");
  if(robotsText.includes("Disallow: /lp/")) errors.push("noindex 확인을 막는 /lp/ 차단");
}else if(!robotsText.includes("Disallow: /")){
  errors.push("배포 전 robots.txt 전체 차단 없음");
}

console.log(JSON.stringify({
  htmlPages:htmlFiles.length,
  uniqueTitles:titles.size,
  uniqueCanonicals:canonicals.size,
  basePath:basePrefix || "/",
  sitemapUrls,
  experimentHtml:Object.fromEntries(["A","C"].map(k=>[k,experimentPages.filter(p=>p.experiment===k).length])),
  experimentSitemapUrls:experimentLocations.length,
  productionReady,
  errors:errors.length
},null,2));
if(errors.length){
  console.error(errors.slice(0,100).join("\n"));
  if(errors.length>100) console.error("외 "+(errors.length-100)+"건");
  process.exit(1);
}
