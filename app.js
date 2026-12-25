const REPO="https://github.com/Hansi1234onandroid/StasisCore-AFK";
const LINKS={repo:REPO,releases:REPO+"/releases",download:REPO+"/releases/latest",issues:REPO+"/issues",
  zip:REPO+"/archive/refs/heads/main.zip",discord:"https://discord.gg/b5j99eXYAV"};
document.querySelectorAll("[data-link]").forEach(a=>a.href=LINKS[a.dataset.link]);
const $=id=>document.getElementById(id);

/* Theme */
const root=document.documentElement;
function theme(t){root.dataset.theme=t}
theme(matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light");
$("theme").onclick=()=>theme(root.dataset.theme==="dark"?"light":"dark");

/* Tabs mit OS-Erkennung */
function tab(win){
  $("tWin").setAttribute("aria-selected",win);$("tLin").setAttribute("aria-selected",!win);
  $("pWin").hidden=!win;$("pLin").hidden=win;
}
$("tWin").onclick=()=>tab(true);$("tLin").onclick=()=>tab(false);
tab(/Windows/i.test(navigator.userAgent));

document.querySelectorAll("[data-copy]").forEach(b=>b.onclick=async()=>{
  try{await navigator.clipboard.writeText($(b.dataset.copy).textContent);b.textContent="Kopiert"}catch{b.textContent="Markieren"}
  setTimeout(()=>b.textContent="Kopieren",1500);
});

/* Einstellungen (steuern die Demo wirklich) */
const FIELDS=[
  ["delay","Verzögerung vor /afk (s)","4","number","Zeit nach dem Beitritt, bevor der erste Befehl gesendet wird."],
  ["lobby","Lobby-Befehl","","text","Optional. Wird vor /afk gesendet, z. B. /server smp. Leer lassen, wenn es keine Lobby gibt."],
  ["cmd","AFK-Befehl","/afk","text","Befehl, der den AFK-Zustand auslöst."],
  ["calm","Position ruhig für (s)","8","number","Danach zählt der Client als „in AFK“."],
  ["pause","Reconnect-Pause (s)","5","number","Wartezeit zwischen Verbindungsversuchen. Echter Standard: 30 s, in der Demo kürzer."]
];
$("set").innerHTML=FIELDS.map(([id,l,v,t,h])=>
  `<div class="fld"><label for="s_${id}">${l}<button class="info" type="button" aria-expanded="false" aria-label="Info: ${l}" data-i="${id}">i</button></label>
   <input id="s_${id}" type="${t}" value="${v}" ${t==="number"?'min="1" max="120"':""}><p id="h_${id}" hidden>${h}</p></div>`).join("");
document.querySelectorAll(".info").forEach(b=>b.onclick=()=>{
  const p=$("h_"+b.dataset.i);p.hidden=!p.hidden;b.setAttribute("aria-expanded",!p.hidden);
});
const S=id=>$("s_"+id).value.trim();
const N=id=>Math.max(1,Math.min(120,parseFloat(S(id))||1));

/* Zustand */
let run=false,phase="off",att=0,timers=[],calmT=0,upS=0,pos=[0,0,0],ver="3.4.0",NEXT="3.5.0",prev=null,pend=false;
const MAXATT=5,clock=()=>new Date().toLocaleTimeString("de-DE");
const LBL={off:["Gestoppt",""],conn:["Verbinde …","wait"],join:["Beitritt","wait"],lobby:["Lobby","wait"],enter:["Betrete AFK","wait"],afk:["In AFK","go"],re:["Reconnect","wait"],stop:["Pause","stop"]};
function say(t,c){const d=document.createElement("div");d.className=c||"";d.textContent=`[${clock()}] ${t}`;$("chat").appendChild(d);
  while($("chat").children.length>120)$("chat").firstChild.remove();$("chat").scrollTop=1e9}
function later(ms,f){timers.push(setTimeout(f,ms*1000))}
function clr(){timers.forEach(clearTimeout);timers=[]}
function render(extra){
  const [t,c]=LBL[phase];$("badge").textContent=extra||t;$("badge").className="badge "+c;
  $("sw").setAttribute("aria-pressed",run);$("swTxt").textContent=run?"■ Stop":"▶ Start";
  const on=run&&["join","lobby","enter","afk"].includes(phase);
  $("hp").textContent=on?"20 / 20":"–";$("hu").textContent=on?"20 / 20":"–";
  $("pos").textContent=on?pos.map(v=>v.toFixed(1)).join(" "):"–";
  $("att").textContent=att+" / "+MAXATT;$("ver").textContent=ver;
}
function setPhase(p,x){phase=p;render(x)}

function connect(){
  if(!run)return;setPhase("conn");say("Verbinde mit play.beispiel.net …","sys");
  later(1.2,()=>{
    att++;pos=[-120.5,70,340.5];setPhase("join");
    say("Beigetreten als StasisBot. Server: Minecraft 1.21","ok");say("[Server] Willkommen auf play.beispiel.net!");
    sequence();
  });
}
function sequence(){
  const d=N("delay");calmT=0;
  say(`Warte ${d} s vor dem ersten Befehl`,"sys");
  later(d,()=>{
    const lobby=S("lobby");
    if(lobby){
      setPhase("lobby");say("> "+lobby,"me");
      later(1.5,()=>{pos=[8.5,64,8.5];say("Serverwechsel erkannt, neue Position","ok");enter()});
    }else enter();
  });
}
function enter(){
  setPhase("enter");say("> "+(S("cmd")||"/afk"),"me");
  later(.8,()=>{pos=[0.5,64,0.5];say("[Server] Du bist jetzt AFK.");calmT=0});
}
function giveUp(){
  say(`Maximale Versuche erreicht (${MAXATT}). Pause von 5 Minuten statt Befehls-Spam.`,"bad");
  setPhase("stop");att=0;render();later(8,()=>{say("Pause vorbei (Demo: 8 s), neuer Versuch","warn");connect()});
}
function drop(msg,mult){
  clr();calmT=0;say(msg,"bad");
  if(att>=MAXATT){giveUp();return}
  const p=N("pause")*(mult||1);let left=Math.round(p);setPhase("re");
  say(`Auto-Reconnect in ${left} s${mult?" (Account noch angemeldet, längere Wartezeit)":""}`,"warn");
  const iv=setInterval(()=>{left--;if(!run||phase!=="re"){clearInterval(iv);return}
    if(left>0)render("Reconnect in "+left+" s");else clearInterval(iv)},1000);
  later(p,connect);
}
$("sw").onclick=()=>{
  if(!run){run=true;say("Gestartet","ok");connect()}
  else{run=false;clr();say("Gestoppt","warn");setPhase("off");pos=[0,0,0];upS=0;att=0;render()}
};
$("bKick").onclick=()=>{if(run&&["join","lobby","enter","afk"].includes(phase))drop("Verbindung getrennt: Kicked for inactivity")};
$("bOnline").onclick=()=>{if(run&&["join","lobby","enter","afk"].includes(phase))drop("Getrennt. Beim nächsten Versuch: You are already logged in",3)};
$("bLobby").onclick=()=>{
  if(!run||!["enter","afk"].includes(phase))return;
  clr();say("Server hat Position und Welt gewechselt (Lobby)","warn");say("Ablauf startet neu","sys");
  pos=[8.5,64,8.5];setPhase("join");sequence();
};

/* Tick: Laufzeit, Speicher, Ruhe-Zähler */
setInterval(()=>{
  if(!run)return;upS++;
  const h=Math.floor(upS/3600),m=Math.floor(upS%3600/60),s=upS%60;
  $("up").textContent=[h,m,s].map(v=>String(v).padStart(2,"0")).join(":");
  $("ram").textContent=(58+Math.round(Math.random()*6))+" MB";
  if(phase==="enter"&&pos[0]===.5){calmT++;
    if(calmT>=N("calm")){att=0;setPhase("afk");say(`Position seit ${calmT} s unverändert: AFK aktiv`,"ok")}
    else render("Ruhig seit "+calmT+" s")}
  if(phase==="afk"&&upS%20===0)say("Keine Bewegungspakete gesendet","sys");
  if(phase==="afk"&&upS%35===0){const w=["Alex","Steve_99","Mira"][upS%3];say(`<${w}> hat jemand Diamanten?`)}
},1000);

/* Befehlszeile */
$("cmdForm").onsubmit=e=>{
  e.preventDefault();const v=$("cmd").value.trim();if(!v)return;$("cmd").value="";
  if(!run||!["join","lobby","enter","afk"].includes(phase)){say("Nicht verbunden. Erst starten.","bad");return}
  say("> "+v,"me");later(.5,()=>say(v.startsWith("/")?"[Server] Befehl ausgeführt.":"<StasisBot> "+v));
};

/* Updates (Simulation) */
const up=t=>$("upl").innerHTML=t;
$("bUp").onclick=()=>{
  $("bInst").hidden=true;up("Prüfe Datei <b>stasiscore-afk-update-v"+NEXT+".tgz</b> …");
  setTimeout(()=>up("Signatur gültig (Ed25519) · Inhalt in Ordnung · Version <b>"+NEXT+"</b> ist neuer als "+ver+".<br>Bestätige die Installation."),1200);
  setTimeout(()=>{$("bInst").hidden=false;pend=true},1200);
};
$("bInst").onclick=()=>{
  if(!pend)return;pend=false;$("bInst").hidden=true;up("Installiere … Client startet neu.");
  setTimeout(()=>{prev=ver;ver=NEXT;render();up("<b>Version "+NEXT+" läuft.</b> Einstellungen, Passwort und Login bleiben erhalten.");say("Update auf "+NEXT+" installiert","ok")},1600);
};
$("bRoll").onclick=()=>{
  if(!prev){up("Keine vorherige Version vorhanden.");return}
  ver=prev;prev=null;render();up("Zurück auf Version <b>"+ver+"</b>.");say("Rollback auf "+ver,"warn");
};

render();
say("Bereit. Schalte oben links auf Start.","sys");

/* Automatische Versionsanzeige: holt die neueste Release von GitHub (nur lesend, ohne Login) */
const API="https://api.github.com/repos/Hansi1234onandroid/StasisCore-AFK/releases/latest";
const CK="stasis_rel",TTL=10*60*1000,DL=REPO+"/releases/download/";
const bump=v=>v.replace(/(\d+)$/,m=>+m+1);
function slim(r){
  if(!r||typeof r.tag_name!=="string"||!/^v?\d+\.\d+\.\d+[\w.\-]*$/.test(r.tag_name))return null;
  if(typeof r.html_url!=="string"||!r.html_url.startsWith(REPO+"/releases/")||!Array.isArray(r.assets))return null;
  const assets=r.assets.filter(a=>a&&/^stasiscore-afk-(setup|paste|update)-[\w.\-]+\.(sh|txt|tgz)$/.test(a.name)
    &&typeof a.browser_download_url==="string"&&a.browser_download_url.startsWith(DL))
    .map(a=>({name:a.name,size:+a.size||0,url:a.browser_download_url,digest:/^sha256:[0-9a-f]{64}$/.test(a.digest||"")?a.digest.slice(7):""}));
  return{tag:r.tag_name.replace(/^v/,""),date:r.published_at||"",assets};
}
function readCache(){try{const c=JSON.parse(localStorage.getItem(CK)||"null");const r=c&&slim({tag_name:c.r.tag,html_url:REPO+"/releases/x",assets:[]});
  return c&&r?c:null}catch{return null}}
async function getRelease(){
  const c=readCache();
  if(c&&Date.now()-c.t<TTL)return c.r;
  try{
    const res=await fetch(API,{headers:{Accept:"application/vnd.github+json"},cache:"no-cache"});
    if(res.ok){const r=slim(await res.json());
      if(r){try{localStorage.setItem(CK,JSON.stringify({t:Date.now(),r}))}catch{}return r}}
  }catch{}
  return c?c.r:null;
}
function show(r){
  const first=ver!==r.tag;
  if(first&&!run&&upS===0){ver=r.tag;NEXT=bump(r.tag);render()}
  $("relV").textContent="v"+r.tag;
  const d=r.date?new Date(r.date).toLocaleDateString("de-DE"):"";
  $("relHero").textContent="Neueste Version: v"+r.tag+(d?" · veröffentlicht am "+d:"");
  $("relD").textContent=d?"Veröffentlicht am "+d+". Die Seite aktualisiert sich selbst.":"Die Seite aktualisiert sich selbst.";
  const ul=$("assets");ul.textContent="";
  const label={setup:"Installer für Linux und Raspberry Pi",paste:"Paste-Datei für SSH ohne Dateiübertragung",update:"Update-Datei für das Browser-Update"};
  r.assets.forEach(a=>{
    if(!a.url.startsWith(DL)||!/^[\w.\-]+$/.test(a.name))return;
    const li=document.createElement("li"),l=document.createElement("a");
    l.href=a.url;l.rel="noopener noreferrer";l.textContent=a.name;li.appendChild(l);
    li.appendChild(document.createTextNode(" · "+label[a.name.split("-")[2]]+(a.size?" · "+(a.size/1048576).toFixed(1)+" MB":"")));
    ul.appendChild(li);
    if(/-setup-/.test(a.name)){
      $("l1").textContent="scp "+a.name+" USER@GERÄT:~";$("l2").textContent="bash "+a.name+" de";
      if(a.digest){$("sha").textContent=a.digest;$("shaBox").hidden=false}
    }
  });
}
async function check(){const r=await getRelease();
  if(r)show(r);else{$("relV").textContent="siehe GitHub";$("relHero").textContent="Neueste Version: siehe Releases-Seite.";
    $("relD").textContent="Die Versionsabfrage ist gerade nicht möglich. Nutze den Download-Button."}}
check();setInterval(check,30*60*1000);
