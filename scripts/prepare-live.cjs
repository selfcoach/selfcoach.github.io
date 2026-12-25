'use strict';
// Build the production release without putting customer data or secrets in the bundle.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),[out,mode]=process.argv.slice(2);
if(!out||!['bootstrap','hosting','enable','rules'].includes(mode))throw Error('Use bootstrap, hosting, enable or rules.');
const dir=path.resolve(out);
const origin='https://selfcoach-b0622.web.app';
if(fs.existsSync(path.join(dir,'firebase.json')))throw Error('Use a fresh output directory.');
fs.mkdirSync(path.join(dir,'functions'),{recursive:true});
function replaceOne(s,from,to){if(!s.includes(from)||s.indexOf(from)!==s.lastIndexOf(from))throw Error('Unexpected source; review before launch: '+from);return s.replace(from,to);}
let code=fs.readFileSync(path.join(root,'functions','index.js'),'utf8');
code=replaceOne(code,"const LIVE=defineBoolean('STRIPE_LIVE_MODE',{default:false});",'const LIVE=Object.freeze({value:()=>true});');
code=replaceOne(code,"cors:['https://selfcoach.github.io']","cors:['https://selfcoach-b0622.web.app']");
fs.writeFileSync(path.join(dir,'functions','index.js'),code);
fs.copyFileSync(path.join(root,'functions','entitlements.js'),path.join(dir,'functions','entitlements.js'));
const pkg=JSON.parse(fs.readFileSync(path.join(root,'functions','package.json'),'utf8'));delete pkg.scripts;
fs.writeFileSync(path.join(dir,'functions','package.json'),JSON.stringify(pkg,null,2)+'\n');
fs.writeFileSync(path.join(dir,'functions','.env.selfcoach-b0622'),[
 'SELFCOACH_ORIGIN='+origin,
 'SELFCOACH_LIVE_CHECKOUT_ENABLED='+(mode==='enable'?'true':'false'),
 'STRIPE_MONTHLY_PRICE_ID=price_1UqcMd1ddc8jlar7MSL8VJ5F',
 'STRIPE_YEARLY_PRICE_ID=price_1UqcMl1ddc8jlar7oc2LYv2A',
 'STRIPE_PORTAL_CONFIGURATION_ID=bpc_1UqcMP1ddc8jlar7D1dhPNVY',
 'SELFCOACH_SANDBOX_TESTERS=disabled',''
].join('\n'),{mode:0o600});
fs.copyFileSync(path.join(root,'firestore.rules'),path.join(dir,'firestore.rules'));
const cfg={functions:{source:'functions',runtime:'nodejs22',codebase:'selfcoach-live'},firestore:{rules:'firestore.rules'}};
const hc=JSON.parse(fs.readFileSync(path.join(root,'firebase.json'),'utf8')).hosting;
if(hc.rewrites?.[0]?.function?.functionId!=='billing')throw Error('Hosting API rewrite mismatch');
delete hc.predeploy;
hc.site='selfcoach-b0622';
cfg.hosting=hc;
fs.mkdirSync(path.join(dir,'public'),{recursive:true});
let html=fs.readFileSync(path.join(root,'index.html'),'utf8');
html=html.replaceAll('https://selfcoach.github.io/',origin+'/').replaceAll('>selfcoach.github.io<','>selfcoach-b0622.web.app<');
html=replaceOne(html,"const billingBase=location.origin==='https://selfcoach.github.io'?SELFCOACH_LIVE_BILLING_V1:'/api/billing';","const billingBase='/api/billing';");
html=replaceOne(html,'<head>','<head>\n<script>if(location.hostname==="selfcoach-b0622.firebaseapp.com"&&location.pathname==="/"){location.replace("https://selfcoach-b0622.web.app"+location.pathname+location.search+location.hash);}</script>');
// A legal page is supplied after the owner confirms the actual public merchant identity.
const legalPath=path.join(root,'legal.html');
if(fs.existsSync(legalPath)){
 const legal=fs.readFileSync(legalPath,'utf8');
 if(!legal.includes('SELFCOACH_PUBLIC_TERMS_V1')||/\[DOPLNIT[^\]]*\]/i.test(legal))throw Error('Incomplete merchant terms; do not activate.');
 fs.writeFileSync(path.join(dir,'public','legal.html'),legal);
 html=replaceOne(html,'<footer class="border-t border-white/10 py-6 text-center text-xs text-doksy-muted">','<footer class="border-t border-white/10 py-6 text-center text-xs text-doksy-muted"><p class="mb-2"><a class="underline" href="/legal.html">Obchodní podmínky, ochrana soukromí a kontakt</a></p>');
 html=replaceOne(html,'Platba se provádí bezpečně přes Stripe.','<a class="underline" href="/legal.html">Obchodní podmínky</a> · Platba se provádí bezpečně přes Stripe.');
}else if(mode==='hosting'||mode==='enable'||mode==='rules')throw Error('Before public hosting/activation, add approved legal.html with actual seller identity, consumer terms and privacy information.');
fs.writeFileSync(path.join(dir,'public','index.html'),html);
fs.writeFileSync(path.join(dir,'firebase.json'),JSON.stringify(cfg,null,2)+'\n');
fs.writeFileSync(path.join(dir,'.firebaserc'),JSON.stringify({projects:{default:'selfcoach-b0622'}},null,2)+'\n');
console.log('Prepared production Firebase release: '+mode+'; canonical origin '+origin);
