'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {digest,choose}=require('../scripts/ci-release.cjs');
const a=digest([['source','backend']]),b=digest([['rules','old']]),c=digest([['rules','new']]);
const initial={schema:1,project:'selfcoach-b0622',commit:'a'.repeat(40),backend:a,rules:b};
test('first deployment or invalid manifest deploys both backend and rules',()=>{
 for(const old of [null,{}, {...initial,project:'wrong'}, {...initial,backend:'bad'}])assert.deepEqual(choose(initial,old),{backend:true,rules:true});
});
test('web-only change skips backend and rules, even across a skipped commit',()=>{
 assert.deepEqual(choose({...initial,commit:'b'.repeat(40)},initial),{backend:false,rules:false});
});
test('changes to backend or rules are deployed independently',()=>{
 assert.deepEqual(choose({...initial,backend:c},initial),{backend:true,rules:false});
 assert.deepEqual(choose({...initial,rules:c},initial),{backend:false,rules:true});
});
