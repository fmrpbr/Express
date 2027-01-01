import {readFile,writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
const dir="android/app/",base=dir+"src/main/",assets=base+"assets/",web=assets+"public/";
import {readFileSync} from "node:fs"; const release=JSON.parse(readFileSync("release.json","utf8")); const [a,b,c]=release.version.split(".").map(Number);
export async function androidShell(id,name,{code=a*1000000+b*1000+c,version=release.version}={}){
const read=p=>readFile(p,"utf8");
const google=JSON.parse(await read(dir+"google-services.json"));
assert.equal(google.project_info.project_id,"express-entregas-2-testes");
assert(google.client.some(c=>c.client_info.android_client_info.package_name===id));
const config=JSON.parse(await read(assets+"capacitor.config.json"));
const gradle=(await read(dir+"build.gradle")).replace('applicationId "com.fmrpbr.express.v2"','applicationId "'+id+'"')
 .replace(/versionName "[^"]+"/,`versionName "${version}"`).replace(/versionCode \d+/,'versionCode '+code);
assert(gradle.includes('applicationId "'+id+'"'));
const strings=base+"res/values/strings.xml";
const labels=(await read(strings)).replaceAll(">Express<",">"+name+"<").replaceAll("com.fmrpbr.express.v2",id);
assert(labels.includes('name="app_name">'+name+'<'));
let manifest=await read(base+"AndroidManifest.xml");
if(!manifest.includes("<!-- parceiros -->")){
  manifest=manifest.replace(/<service android:name="\.ExpressCourierOverlayService"[^]*?<\/service>/,"")
    .replace(/<service android:name="com\.equimaps\.capacitor_background_geolocation\.BackgroundGeolocationService"[^]*?\/>/,"")
    .replace(/<uses-permission android:name="android.permission.(SYSTEM_ALERT_WINDOW|FOREGROUND_SERVICE[^"]*)"\s*\/>/g,"");
  const permissions=["SYSTEM_ALERT_WINDOW","FOREGROUND_SERVICE","FOREGROUND_SERVICE_LOCATION","FOREGROUND_SERVICE_SPECIAL_USE","ACCESS_BACKGROUND_LOCATION","ACCESS_FINE_LOCATION","ACCESS_COARSE_LOCATION"];
  manifest=manifest.replace("</manifest>",'<!-- parceiros -->'+permissions.map(p=>'<uses-permission android:name="android.permission.'+p+'" tools:node="remove"/>').join("\n")+
    '</manifest>')
    .replace("</application>",'<service android:name="com.equimaps.capacitor_background_geolocation.BackgroundGeolocationService" tools:node="remove"/></application>');
}
for(const [file,s] of [[dir+"build.gradle",gradle],[strings,labels],[base+"AndroidManifest.xml",manifest],
 [assets+"capacitor.config.json",JSON.stringify({...config,appId:id,appName:name})]])await writeFile(file,s);
return web;
}
