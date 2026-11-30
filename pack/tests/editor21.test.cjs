const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'../src'),ctx=vm.createContext({console,window:{addEventListener(){}},globalThis:{}});
for(const file of ['models.js','cargo-geometry.js','editor21.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),ctx,{filename:file});
const result=vm.runInContext(`(()=>{
 const trucks=[{vehicle:{L:13600,W:2450,H:2450,maxPayload:22000}}],items=[{weight:100000,qty:1}];
 const box={zone:{type:'truck',truck:0,section:0},x:0,y:0,z:0,l:1200,w:800,h:1500,item:{weight:100000}};
 return {empty:packSummary21(trucks,[],items,0),over:packSummary21(trucks,[box],items,0),corner:chooseHudPosition21(1000,700,250,200,[{x:0,y:0,w:400,h:350}],null),preferred:chooseHudPosition21(1000,700,250,200,[],null)};
})()`,ctx);
assert.equal(result.empty.shortfall,78000);assert.equal(result.over.over,78000);assert.equal(result.over.count,1);assert.equal(result.over.area,.96);assert.equal(result.over.length,1.2);assert.equal(result.over.volume,1.44);assert.equal(result.preferred.x,12);assert.equal(result.preferred.y,12);assert(result.corner.y>=350||result.corner.x>=400);
assert(vm.runInContext(`(()=>{
 const bottom={x:12,y:388};
 if(!fitsHudPosition21(800,600,270,200,bottom)||fitsHudPosition21(800,600,270,460,bottom))return false;
 const expanded=chooseHudPosition21(800,600,270,460,[{x:0,y:0,w:280,h:280}],bottom);
 return expanded.y<bottom.y&&fitsHudPosition21(800,600,270,460,expanded);
})()`,ctx),'opening a report near the bottom relocates it fully into the scene');
const placement=vm.runInContext(`(()=>{
 const panel={offsetWidth:270,offsetHeight:200,style:{},matches:()=>true,contains:()=>true};
 const details={open:false};
 const bottom={x:12,y:388};
 let showTool=false;
 const tool={offsetWidth:270,getBoundingClientRect:()=>({left:bottom.x,top:bottom.y,width:270,height:40})};
 $=id=>({'scene-report21':panel,'scene-details21':details,'scene-tools15':showTool?tool:null})[id];
 hudPosition21=bottom;
 positionHud21(true);
 details.open=true;panel.offsetHeight=460;
 positionHud21(true);
 const expandedFits=fitsHudPosition21(800,600,270,460,hudPosition21)&&panel.style.transform.includes('translate');
 details.open=false;panel.offsetHeight=200;
 positionHud21(true);
 const collapsedReturns=hudPosition21.x===bottom.x&&hudPosition21.y===bottom.y;
 details.open=true;panel.offsetHeight=460;
 positionHud21(true);
 showTool=true;details.open=false;panel.offsetHeight=200;
 positionHud21(true);
 const collapsedAvoidsTool=overlapArea21({...hudPosition21,w:270,h:200},{...bottom,w:270,h:40})===0;
 return {expandedFits,collapsedReturns,collapsedAvoidsTool};
})()`,Object.assign(ctx,{
 $:id=>null,_camera:{},_canvasEl:{getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})},
 _sceneRecords20:[],project:{cur:0,boxes:[]},performance:{now:()=>100},
 document:{activeElement:{},querySelector:()=>({getBoundingClientRect:()=>({left:0,top:0})})},
}));
assert(placement.expandedFits,'a hovered and focused report moves up when opening would clip it');
assert(placement.collapsedReturns,'the report returns to its compact position even while it is hovered and focused');
assert(placement.collapsedAvoidsTool,'the report avoids its previous compact position if the spot is now occupied');
assert.equal(vm.runInContext(`packSummary21([{vehicle:{L:13600,W:2450,H:2450,maxPayload:22000}}],[{zone:{type:'truck',truck:0,section:0},x:5000,y:0,z:0,l:1200,w:800,h:1500,item:{weight:500}}],[{weight:500,qty:1}],0).length`,ctx),1.2,'empty space before cargo is not occupied length');
// Exercise the actual worker command. Pinned warehouse items must not be passed
// as fixed positions by the only public calculate action.
const source=fs.readFileSync(path.join(root,'controls14.js'),'utf8'),run=source.slice(source.indexOf('function runPlanning14('),source.indexOf('function applyPlanning14('));
const fields={};const ui=vm.createContext({console,Worker:class{constructor(){ui.worker=this}postMessage(value){ui.payload=value}},$:id=>fields[id]||(fields[id]={value:'balance',querySelectorAll:()=>[]}),project:{trucks:[{vehicle:{L:13600,W:2450,H:2450,maxPayload:22000}}],boxes:[{id:1,pinned:true,item:{ci:0},zone:{type:'wh',side:'R'}}]},currentItems:[],planningSerial:0,planWorker:null,planningChoices:[],rememberEdit(){},readCargo:()=>[{name:'Паллета',L:1200,W:800,H:1500,qty:10,weight:500}],escapeHtml:s=>s,applyPlanning14:p=>{ui.applied=p}});
vm.runInContext(run+';runPlanning14()',ui);
assert.equal(ui.payload.fixed.length,0);assert.equal(ui.payload.items[0].qty,10);assert.equal(ui.payload.items[0].weight,500);
assert(source.includes("$('btnCalc').onclick=()=>runPlanning14()"));assert(source.includes("$('btnAuto').hidden=true"));
console.log('Single calculate command releases warehouse pins; 100 t / 22 t warning, footprint, volume and free HUD corner passed.');
