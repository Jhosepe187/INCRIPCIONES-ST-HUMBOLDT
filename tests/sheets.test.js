import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const source=fs.readFileSync(new URL('../google-apps-script/Code.gs',import.meta.url),'utf8');
const data={tipo:'nuevo',estudiantes:[{nombre:'=FORMULA()',dni:'00123456',grado:'1.º',nivel:'Primaria'}],contactos:[{parentesco:'Madre',nombre:'Contacto',dni:'00012345',celular:'900000000'}],correo:'prueba@example.com',direccion:'Dirección',ocupacion:'Docente'};
function setup({access='PRIVATE',driveFails=false}={}){
  const sheets=new Map();
  let failWrite=false;
  function makeSheet(name){
    const values=[],notes=[];
    const sheet={values,notes,setFrozenRows(){},getLastRow:()=>name==='REGISTROS WEB'?values.length:Math.max(values.length,25),appendRow(row){values.push(row);},getDataRange(){return {getValues:()=>Array.from({length:values.length},(_,i)=>values[i]?[...values[i]]:[])};},getRange(r,c,n=1,m=1){return {
      getDisplayValues:()=>Array.from({length:n},(_,i)=>Array.from({length:m},(_,j)=>String(values[r+i-1]?.[c+j-1]??''))),
      getNotes:()=>Array.from({length:n},(_,i)=>[notes[r+i-1]||'']),
      setNote(value){notes[r-1]=value;return this;},setNumberFormat(){return this;},
      setValues(rows){if(failWrite&&name!=='REGISTROS WEB'){failWrite=false;throw new Error('Fallo simulado');}rows.forEach((row,i)=>row.forEach((v,j)=>{values[r+i-1]??=[];values[r+i-1][c+j-1]=v;}));return this;},
      setValue(value){return this.setValues([[value]]);},
      getValue(){return values[r-1]?.[c-1]??'';}
    };}};
    sheets.set(name,sheet);return sheet;
  }
  const files=[];
  const folder={
    getSharingAccess:()=>access,
    getFilesByName:name=>{const found=files.filter(f=>f.name===name);return {hasNext:()=>found.length>0,next:()=>found.shift()};},
    createFile(blob){if(driveFails)throw new Error('Drive no disponible');const url='https://drive.google.com/file/d/'+files.length;const file={...blob,getUrl:()=>url};files.push(file);return file;}
  };
  const DriveApp={Access:{ANYONE:'ANYONE',ANYONE_WITH_LINK:'ANYONE_WITH_LINK',PRIVATE:'PRIVATE',DOMAIN:'DOMAIN'},getFolderById:id=>{assert.equal(id,'1St3pzdAjdf5ApQUZukUqbNPUw83fqdab');return folder;}};
  const Utilities={base64Decode:value=>[...Buffer.from(value,'base64')].map(b=>b>127?b-256:b),newBlob:(bytes,type,name)=>({bytes,type,name})};
  const target=makeSheet('1° PRIMARIA');
  target.values[5]=Array(16).fill('');target.values[5][12]='PAGO EXISTENTE';
  const context=vm.createContext({ContentService:{MimeType:{JSON:'json'},createTextOutput:JSON.parse},PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'secret'})},LockService:{getScriptLock:()=>({waitLock(){},hasLock:()=>true,releaseLock(){}})},SpreadsheetApp:{openById:()=>({getSheetByName:name=>sheets.get(name),insertSheet:makeSheet}),flush(){}},DriveApp,Utilities,String,Date,Set,JSON});
  // El mock conserva el encadenamiento de ContentService.
  context.ContentService.createTextOutput=value=>({setMimeType:()=>JSON.parse(value)});
  vm.runInContext(source,context);
  const send=(payload=data,id='10000000-0000-4000-8000-000000000001',secret='secret',extra={})=>context.doPost({postData:{contents:JSON.stringify({secret,id,data:payload,...extra})}});
  const read=(id='10000000-0000-4000-8000-000000000001',secret='secret')=>context.doPost({postData:{contents:JSON.stringify({secret,id,action:'ficha'})}});
  const sendWithPdf=(pdf=Buffer.from('%PDF-1.3 ficha').toString('base64'))=>send(data,undefined,undefined,{pdf,fileName:'matricula-2027-estudiante-10000000.pdf'});
  return {send,read,sendWithPdf,files,target,sheets,failNext:()=>{failWrite=true;}};
}
test('Google bridge: mapeo de columnas, ceros, fórmulas neutralizadas, pagos intactos y reintento sin duplicados',()=>{
  const {send,target,sheets}=setup();
  assert.equal(send().ok,true);
  assert.equal(target.values[5][2],"'=FORMULA()");
  assert.equal(target.values[5][4],'00123456');
  assert.equal(target.values[5][12],'PAGO EXISTENTE');
  assert.equal(send().ok,true);
  assert.equal(target.values.filter(row=>row?.[4]==='00123456').length,1);
  assert.equal(sheets.get('REGISTROS WEB').values[1][2],'COMPLETO');
  assert.equal(send(data,'20000000-0000-4000-8000-000000000001').status,409);
});
test('Google bridge: recuperar envío interrumpido y rechazar clave incorrecta',()=>{
  const {send,failNext,sheets}=setup();
  assert.equal(send(data,undefined,'incorrecta').ok,false);
  assert.equal(sheets.has('REGISTROS WEB'),false);
  failNext();
  assert.equal(send().ok,false);
  assert.equal(send().ok,true);
  assert.equal(sheets.get('REGISTROS WEB').values[1][2],'COMPLETO');
});
test('Google bridge: la ficha del enlace se lee solo con la clave y solo si el registro está completo',()=>{
  const {send,read,failNext,sheets}=setup();
  assert.equal(read().status,404,'sin registros todavía');
  failNext();
  assert.equal(send().ok,false);
  assert.equal(read().status,404,'un registro PENDIENTE no entrega ficha');
  assert.equal(send().ok,true);
  const result=read();
  assert.equal(result.ok,true);
  assert.deepEqual(result.data,data);
  assert.equal(read('10000000-0000-4000-8000-000000000001'.toUpperCase()).ok,true);
  assert.equal(read(undefined,'incorrecta').ok,false);
  assert.equal(read(undefined,'incorrecta').data,undefined);
  assert.equal(read('20000000-0000-4000-8000-000000000001').status,404);
  assert.equal(sheets.get('REGISTROS WEB').values.length,2,'leer no escribe');
});
test('Drive: la ficha se archiva una vez en la carpeta privada y su enlace queda en REGISTROS WEB',()=>{
  const {sendWithPdf,files,sheets}=setup();
  assert.equal(sendWithPdf().ok,true);
  assert.equal(files.length,1);
  assert.equal(files[0].name,'matricula-2027-estudiante-10000000.pdf');
  assert.equal(files[0].type,'application/pdf');
  const log=sheets.get('REGISTROS WEB').values;
  assert.equal(log[0][8],'FICHA PDF (DRIVE)');
  assert.equal(log[1][8],'https://drive.google.com/file/d/0');
  assert.equal(sendWithPdf().ok,true,'reintento');
  assert.equal(files.length,1,'el reintento no duplica la ficha');
});
test('Drive: si falla o la carpeta es pública, la matrícula igual se registra y se anota el motivo',()=>{
  const failing=setup({driveFails:true});
  assert.equal(failing.sendWithPdf().ok,true);
  assert.equal(failing.sheets.get('REGISTROS WEB').values[1][2],'COMPLETO');
  assert.match(failing.sheets.get('REGISTROS WEB').values[1][8],/^NO GUARDADA: Drive no disponible/);
  const open=setup({access:'ANYONE_WITH_LINK'});
  assert.equal(open.sendWithPdf().ok,true);
  assert.equal(open.files.length,0,'no guarda fichas en una carpeta pública');
  assert.match(open.sheets.get('REGISTROS WEB').values[1][8],/carpeta de fichas es pública/);
  const notPdf=setup();
  assert.equal(notPdf.sendWithPdf(Buffer.from('<html>').toString('base64')).ok,true);
  assert.equal(notPdf.files.length,0);
  assert.match(notPdf.sheets.get('REGISTROS WEB').values[1][8],/no es un PDF/);
});
test('Drive: un registro completo sin ficha archivada la guarda en el siguiente reintento',()=>{
  const {send,sendWithPdf,files,sheets}=setup();
  assert.equal(send().ok,true);
  assert.equal(files.length,0);
  assert.equal(sendWithPdf().ok,true);
  assert.equal(files.length,1);
  assert.equal(sheets.get('REGISTROS WEB').values[1][8],'https://drive.google.com/file/d/0');
});
