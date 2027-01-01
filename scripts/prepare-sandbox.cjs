'use strict';
// Generate an isolated deployment directory. No keys, no production hosting/rules writes.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),[out,site,emails]=process.argv.slice(2);
if(!out||!/^selfcoach-b0622-stripe-test(?:-[a-z0-9]+)?$/.test(site||'')||!emails?.split(',').every(e=>/^[^\s,@=]+@[^\s,@=]+\.[^\s,@=]+$/.test(e)))throw Error('Use a dedicated sandbox site and one or more tester emails.');
const dir=path.resolve(out);
if(fs.existsSync(path.join(dir,'firebase.json')))throw Error('Use a fresh output directory.');
fs.mkdirSync(path.join(dir,'functions'),{recursive:true});fs.mkdirSync(path.join(dir,'public'),{recursive:true});
const src=fs.readFileSync(path.join(root,'functions','index.js'),'utf8');
function replaceOne(s,pattern,replacement){if(!s.includes(pattern)||s.indexOf(pattern)!==s.lastIndexOf(pattern))throw Error('Unexpected backend source; manual review required: '+pattern);return s.replace(pattern,replacement);}
let code=replaceOne(src,"defineSecret('STRIPE_SECRET_KEY')","defineSecret('SELFCOACH_SANDBOX_STRIPE_KEY')");
code=replaceOne(code,"defineSecret('STRIPE_WEBHOOK_SECRET')","defineSecret('SELFCOACH_SANDBOX_WEBHOOK_SECRET')");
code=replaceOne(code,"const LIVE=defineBoolean('STRIPE_LIVE_MODE',{default:false});","const LIVE=Object.freeze({value:()=>false});");
code=replaceOne(code,"exports.billing=onRequest(","exports.billingSandbox=onRequest(");
code=replaceOne(code,"maxInstances:5","maxInstances:2");
fs.writeFileSync(path.join(dir,'functions','index.js'),code);
for(const f of ['entitlements.js','country-policy.js','country-policy.json','marketing.js','fx-rates.js','fixed-catalog.json'])fs.copyFileSync(path.join(root,'functions',f),path.join(dir,'functions',f));
const pkg=JSON.parse(fs.readFileSync(path.join(root,'functions','package.json'),'utf8'));delete pkg.scripts;pkg.name='selfcoach-billing-sandbox';
fs.writeFileSync(path.join(dir,'functions','package.json'),JSON.stringify(pkg,null,2)+'\n');
fs.writeFileSync(path.join(dir,'functions','.env.selfcoach-b0622'),'SELFCOACH_ORIGIN=https://'+site+'.web.app\nSELFCOACH_SANDBOX_TESTERS='+emails.toLowerCase()+'\n',{mode:0o600});
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const match=html.match(/appApi\.initializeApp\((\{[^\n]+?\})\);/);
if(!match||!match[1].includes('projectId:"selfcoach-b0622"'))throw Error('Firebase public config not found or wrong project');
const page=replaceOne(fs.readFileSync(path.join(root,'sandbox','billing-test.html'),'utf8'),'__FIREBASE_PUBLIC_CONFIG__',match[1]);
fs.writeFileSync(path.join(dir,'public','index.html'),page);
const cfg={functions:{source:'functions',runtime:'nodejs22',codebase:'selfcoach-sandbox'},hosting:{target:'selfcoach-sandbox',public:'public',ignore:['firebase.json','**/.*','**/node_modules/**'],rewrites:[{source:'/api/billing/**',function:{functionId:'billingSandbox',region:'europe-west1'}}],headers:[{source:'**',headers:[{key:'Content-Security-Policy',value:"default-src 'self'; script-src 'self' 'unsafe-inline' https://www.gstatic.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.googleapis.com https://*.firebaseapp.com https://www.gstatic.com; img-src 'self' data:; frame-src https://*.firebaseapp.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"},{key:'Cache-Control',value:'no-store'},{key:'Referrer-Policy',value:'strict-origin-when-cross-origin'}]}]}};
fs.writeFileSync(path.join(dir,'firebase.json'),JSON.stringify(cfg,null,2)+'\n');
fs.writeFileSync(path.join(dir,'.firebaserc'),JSON.stringify({projects:{default:'selfcoach-b0622'},targets:{'selfcoach-b0622':{hosting:{'selfcoach-sandbox':[site]}}}},null,2)+'\n');
console.log('Prepared isolated sandbox deployment for https://'+site+'.web.app');
