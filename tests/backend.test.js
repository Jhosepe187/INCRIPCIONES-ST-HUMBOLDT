import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../backend/server.js';
import {validate} from '../backend/validation.js';
import {createPdf,pensionFor} from '../backend/pdf.js';
import {lookupDni,normalizePerson} from '../backend/dni.js';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

export const sample={tipo:'nuevo',estudiantes:[{nombre:'ESTUDIANTE DE PRUEBA',dni:'00123456',grado:'1.º',nivel:'Primaria',procedencia:'Colegio de prueba'}],contactos:[{parentesco:'Madre',nombre:'MADRE DE PRUEBA',dni:'00012345',celular:'900000000'},{parentesco:'Padre',nombre:'PADRE DE PRUEBA',dni:'00054321',celular:'911111111'}],correo:'prueba@example.com',direccion:'Dirección de prueba',ocupacion:'Docente'};
test('validación conserva ceros y rechaza grados, DNI duplicados y parentescos inválidos',()=>{
  assert.equal(validate(sample).estudiantes[0].dni,'00123456');
  assert.throws(()=>validate({...sample,estudiantes:[{...sample.estudiantes[0],nivel:'Secundaria',grado:'6.º'}]}));
  assert.throws(()=>validate({...sample,estudiantes:[...sample.estudiantes,...sample.estudiantes]}));
  assert.throws(()=>validate({...sample,contactos:[{...sample.contactos[0],parentesco:'otro'},sample.contactos[1]]}));
});
test('validación: los datos de la madre y del padre son obligatorios',()=>{
  const [madre,padre]=sample.contactos;
  assert.deepEqual(validate(sample).contactos.map(c=>c.parentesco),['Madre','Padre']);
  assert.throws(()=>validate({...sample,contactos:[madre]}),/madre y del padre/);
  assert.throws(()=>validate({...sample,contactos:[padre]}),/madre y del padre/);
  assert.throws(()=>validate({...sample,contactos:[madre,{...padre,parentesco:'Madre'}]}),/madre y del padre/);
  assert.throws(()=>validate({...sample,contactos:[madre,{...padre,parentesco:'Apoderado/a'}]}),/madre y del padre/);
  assert.throws(()=>validate({...sample,contactos:[madre,{...padre,dni:madre.dni}]}),/mismo DNI/);
  assert.throws(()=>validate({...sample,contactos:[madre,{...padre,celular:''}]}),/celular/);
  assert.throws(()=>validate({...sample,contactos:[madre,padre,{...padre,dni:'00099999'}]}),/madre y del padre/);
});
test('fichas de 1, 2 y 3 hermanos: una página familiar y tarifas de las referencias',async()=>{
  for(const total of [1,2,3,4]) {
    const pdf=await createPdf({...sample,estudiantes:Array.from({length:total},(_,i)=>({...sample.estudiantes[0],dni:String(i).padStart(8,'0')}))});
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    assert.equal((pdf.toString('latin1').match(/\/Type \/Page\b/g)||[]).length,Math.ceil(total/3));
  }
  assert.equal(pensionFor(2,0,9),'S/ 480.00');
  assert.equal(pensionFor(2,1,9),'S/ 470.00');
  assert.equal(pensionFor(3,0,9),'S/ 500.00');
  assert.equal(pensionFor(3,2,9),'S/ 450.00');
});
test('CSS original y animaciones idénticos a FRONTED FINAL',()=>{
  const baseline=execFileSync('git',['show','54241f4:estilos.css'],{encoding:'utf8'});
  const current=readFileSync(new URL('../public/css/estilos.css',import.meta.url),'utf8');
  assert.equal(current.replace(/\r\n/g,'\n'),baseline.replace(/\r\n/g,'\n'));
});
test('consulta DNI: nombres, dirección ausente, fallos y token solo en Authorization',async()=>{
  const result=normalizePerson({dni:'00012345',nombres:'NOMBRE PRUEBA',apellidoPaterno:'APELLIDO',apellidoMaterno:'SEGUNDO'},'00012345');
  assert.equal(result.nombre,'APELLIDO SEGUNDO NOMBRE PRUEBA');assert.equal(result.direccion,'');
  assert.throws(()=>normalizePerson({success:false},'00012345'));
  await assert.rejects(()=>lookupDni('123',{token:'secreto'}));
  await assert.rejects(()=>lookupDni('00012345',{token:''}));
  let inspected=false;
  await lookupDni('00012345',{token:'secreto',fetcher:async(url,opts)=>{
    assert.ok(!url.includes('secreto'));assert.equal(opts.headers.Authorization,'Bearer secreto');inspected=true;
    return {ok:true,json:async()=>({dni:'00012345',nombres:'PRUEBA',apellidoPaterno:'APELLIDO'})};
  }});assert.equal(inspected,true);
});
test('API: registro confirmado, enlace firmado a la ficha, error real de Google, validación y rutas privadas',async t=>{
  process.env.FICHA_SECRET='clave-de-prueba';
  t.after(()=>{delete process.env.FICHA_SECRET;});
  const received=[];
  const stored=new Map();
  const server=createApp({
    lookup:async dni=>({dni,nombre:'CONTACTO PRUEBA',direccion:''}),
    save:async(data,id,pdf)=>{received.push({data,id,pdf});if(data.correo==='error@example.com'){const e=new Error('Google no confirmó');e.status=502;throw e;}stored.set(id,data);},
    load:async id=>{if(!stored.has(id)){const e=new Error('No se encontró la matrícula de este enlace.');e.status=404;throw e;}return stored.get(id);}
  }).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const id='10000000-0000-4000-8000-000000000001';
  const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':id,...headers},body:JSON.stringify(data)});
  const saved=await post('/api/matriculas',sample);
  assert.equal(saved.status,200);
  const result=await saved.json();
  assert.equal(received[0].data.estudiantes[0].dni,'00123456');
  // La ficha viaja con el registro para archivarse en la carpeta privada de Drive.
  assert.ok(Buffer.isBuffer(received[0].pdf));
  assert.equal(received[0].pdf.subarray(0,5).toString(),'%PDF-');
  assert.equal(result.ok,true);
  // El enlace no lleva datos personales: solo el identificador y la firma.
  assert.match(result.ficha,new RegExp(`^${base}/api/ficha/${id}/[A-Za-z0-9_-]{22}$`));
  assert.doesNotMatch(result.ficha,/00123456|ESTUDIANTE|prueba@example/);
  const ficha=await fetch(result.ficha);
  assert.equal(ficha.status,200);
  assert.match(ficha.headers.get('content-type'),/application\/pdf/);
  assert.match(ficha.headers.get('content-disposition'),/^inline; filename="matricula-2027-estudiante-de-prueba\.pdf"$/);
  assert.equal(ficha.headers.get('cache-control'),'no-store');
  assert.equal(Buffer.from(await ficha.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
  // Firma alterada, otro identificador con la misma firma o enlace de una matrícula inexistente.
  const signature=result.ficha.split('/').at(-1);
  const forged=signature.slice(0,-1)+(signature.at(-1)==='A'?'B':'A');
  assert.equal((await fetch(`${base}/api/ficha/${id}/${forged}`)).status,404);
  assert.equal((await fetch(`${base}/api/ficha/20000000-0000-4000-8000-000000000001/${signature}`)).status,404);
  const {fichaUrl}=await import('../backend/ficha.js');
  assert.equal((await fetch(fichaUrl(base,'30000000-0000-4000-8000-000000000001'))).status,404);
  // PUBLIC_URL fija el dominio del enlace (el que abre el colegio desde WhatsApp).
  process.env.PUBLIC_URL='https://matricula.colegio.example/';
  try { assert.match((await (await post('/api/matriculas',sample)).json()).ficha,/^https:\/\/matricula\.colegio\.example\/api\/ficha\//); }
  finally { delete process.env.PUBLIC_URL; }
  assert.equal((await post('/api/matriculas',{...sample,correo:'error@example.com'})).status,502);
  assert.equal((await post('/api/matriculas',{})).status,400);
  assert.equal((await post('/api/dni',{dni:'123'})).status,400);
  assert.equal((await (await post('/api/dni',{dni:'00012345'})).json()).nombre,'CONTACTO PRUEBA');
  assert.equal((await fetch(base+'/.env')).status,404);
  assert.equal((await fetch(base+'/google-apps-script/Code.gs')).status,404);
  const pdf=await post('/api/pdf',sample);
  assert.match(pdf.headers.get('content-type'),/application\/pdf/);
  assert.equal((await pdf.arrayBuffer()).byteLength>1000,true);
  // No existe adjunto automático en el servidor (Playwright): todo ocurre en el WhatsApp de la familia.
  assert.equal((await fetch(base+'/api/whatsapp/adjuntar',{method:'POST',headers:{'Content-Type':'application/pdf',Origin:base},body:'%PDF-'})).status,404);
});
test('Vercel: api/index.js publica la app y acepta el origen HTTPS detrás del proxy',async t=>{
  // Vercel termina HTTPS en su proxy y la función recibe HTTP con X-Forwarded-Proto: https.
  const start=async app=>{const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());return `127.0.0.1:${server.address().port}`;};
  const call=(host,extra={})=>fetch(`http://${host}/api/dni`,{method:'POST',headers:{'Content-Type':'application/json',Origin:`https://${host}`,'X-Forwarded-Proto':'https',...extra},body:JSON.stringify({dni:'123'})});
  process.env.VERCEL='1';
  let vercelApp;
  try { vercelApp=(await import('../api/index.js')).default; } finally { delete process.env.VERCEL; }
  assert.equal((await call(await start(vercelApp),{'X-Forwarded-For':'203.0.113.7'})).status,400,'llega a la validación: el origen HTTPS se reconoce');
  assert.equal((await call(await start(createApp()))).status,403,'fuera de Vercel no se confía en X-Forwarded-Proto');
});
