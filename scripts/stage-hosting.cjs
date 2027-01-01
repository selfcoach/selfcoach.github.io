const fs=require('node:fs');const path=require('node:path');
const root=path.resolve(__dirname,'..');fs.mkdirSync(path.join(root,'public'),{recursive:true});fs.copyFileSync(path.join(root,'index.html'),path.join(root,'public','index.html'));

fs.copyFileSync(path.join(root,'i18n.js'),path.join(root,'public','i18n.js'));

for(const f of ['philosophy.html','en/philosophy.html','philosophy.css','sitemap.xml','robots.txt']){
 const dest=path.join(root,'public',f);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(root,f),dest);
}
