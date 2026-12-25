'use strict';
// Generate the public page locally in authorized Cloud Shell instead of committing
// the full merchant contact details to public Git history.
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const readline=require('node:readline/promises');
const ROOT=path.resolve(__dirname,'..'), ICO='30276446', CONTACT='vlastikdesign@gmail.com';
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
async function supportPhone(){
 let phone=process.env.SELFCOACH_PUBLIC_SUPPORT_PHONE?.trim();
 // CI must never access the Stripe key. The approved contact is already public.
 // A repository variable may override the published number when the owner changes it.
 if(process.env.GITHUB_ACTIONS==='true'){
  if(!phone){
   const r=await fetch('https://selfcoach-b0622.web.app/legal.html',{signal:AbortSignal.timeout(15000),cache:'no-store'});
   if(!r.ok)throw Error('Veřejná právní stránka není dostupná. Nastav SELFCOACH_PUBLIC_SUPPORT_PHONE v GitHub Actions Variables.');
   const page=await r.text();
   if(!page.includes('SELFCOACH_PUBLIC_TERMS_V1'))throw Error('Nelze ověřit veřejné kontaktní údaje.');
   phone=page.match(/Telefon:\s*(\+?[0-9 ()-]{7,25})\s*<\/p>/i)?.[1]?.trim();
  }
  if(!/^\+?[0-9 ()-]{7,25}$/.test(phone||''))throw Error('Chybí schválené veřejné telefonní číslo. Nastav SELFCOACH_PUBLIC_SUPPORT_PHONE jako GitHub Actions variable.');
  return phone;
 }
 if(!phone){
  try{
   const key=execFileSync('gcloud',['secrets','versions','access','latest','--secret=STRIPE_SECRET_KEY','--project=selfcoach-b0622'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
   const r=await fetch('https://api.stripe.com/v1/account',{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(10000)});
   if(r.ok){const a=await r.json();if(a.id==='acct_1UbPpB1ddc8jlar7')phone=a.business_profile?.support_phone;}
  }catch{/* The restricted key may lack account read; no extra permissions are requested. */}
 }
 if(!phone){
  const rl=readline.createInterface({input:process.stdin,output:process.stdout});
  try{phone=(await rl.question('Zadej veřejné telefonní číslo podpory uvedené ve Stripe (bude na webu): ')).trim();}finally{rl.close();}
 }
 if(!/^\+?[0-9 ()-]{7,25}$/.test(phone||''))throw Error('Chybí platné veřejné telefonní číslo.');
 return phone;
}
async function run(){
 const r=await fetch('https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/'+ICO,{signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('ARES momentálně neodpovídá: HTTP '+r.status);
 const a=await r.json();
 if(a.ico!==ICO||a.obchodniJmeno!=='Vlastimil Horyna'||a.datumZaniku||a.seznamRegistraci?.stavZdrojeRzp!=='AKTIVNI'||!a.sidlo?.textovaAdresa)throw Error('Registrace se změnila. Před nasazením ověř údaje provozovatele.');
 const phone=await supportPhone();
 const fields={__MERCHANT_ICO__:ICO,__MERCHANT_NAME__:a.obchodniJmeno,__MERCHANT_ADDRESS__:a.sidlo.textovaAdresa+', Česká republika',__SUPPORT_PHONE__:phone};
 let html=fs.readFileSync(path.join(ROOT,'legal.template.html'),'utf8');
 for(const [k,v] of Object.entries(fields)){if(!html.includes(k))throw Error('Missing legal template field '+k);html=html.replaceAll(k,esc(v));}
 if(/__MERCHANT_|__SUPPORT_PHONE__/.test(html)||!html.includes(CONTACT)||!html.includes('SELFCOACH_PUBLIC_TERMS_V1'))throw Error('Incomplete legal page.');
 fs.writeFileSync(path.join(ROOT,'legal.html'),html,{mode:0o600});
 console.log('Vytvořeno legal.html — ověřené IČO '+ICO+', veřejný kontakt '+CONTACT+'.');
 console.log('Prohlédni si podmínky v Cloud Shell Editoru před zveřejněním.');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
