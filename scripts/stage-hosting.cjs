const fs=require('node:fs');const path=require('node:path');
const root=path.resolve(__dirname,'..');fs.mkdirSync(path.join(root,'public'),{recursive:true});fs.copyFileSync(path.join(root,'index.html'),path.join(root,'public','index.html'));

fs.copyFileSync(path.join(root,'i18n.js'),path.join(root,'public','i18n.js'));
