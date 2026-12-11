import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const FICHA = 'https://matriculas.example/api/ficha/10000000-0000-4000-8000-000000000001/firmaDePrueba0123456789';
const WEB_CHAT = /^https:\/\/web\.whatsapp\.com\/send\?phone=51901648212&text=/;
const MOBILE_CHAT = /^https:\/\/wa\.me\/51901648212\?text=/;
const SAVED = /Matrícula guardada\. Pulsa Enviar en WhatsApp/;
const textOf = url => decodeURIComponent(new URL(url).searchParams.get('text'));

// touch: celular o tablet (pointer: coarse). popupBlocked: el navegador no deja abrir la pestaña.
function setup({saveSucceeds = true, url = 'http://localhost:3000', touch = false, popupBlocked = false, beforeSave, consent = true, fatherDni = '00054321'} = {}){
  const dom=new JSDOM(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),{url,runScripts:'outside-only'});
  const {window}=dom,doc=window.document;
  window.scrollTo=()=>{};
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  window.matchMedia = query => ({matches: touch && query === '(pointer: coarse)'});
  const submissions = [];
  const tabs = [];
  const opened = [];
  const navigations = [];
  window.open = (href, target, features) => {
    opened.push({href, target, features});
    if (popupBlocked || href) return null;
    const tab = {closed: false, opener: window, location: {href: 'about:blank'}, document: {title: '', body: {style: {}, textContent: ''}}, close() { this.closed = true; }};
    tabs.push(tab);
    return tab;
  };
  window.fetch=async(path,options)=>{
    const body=JSON.parse(options.body);
    if(path==='/api/dni')return new Response(JSON.stringify({dni:body.dni,nombre:'CONTACTO CONSULTADO',direccion:''}));
    if(path==='/api/matriculas') {
      submissions.push({body, headers: options.headers});
      await beforeSave?.();
      if (!saveSucceeds) return new Response(JSON.stringify({error: 'Google Sheets no confirmó el registro.'}), {status: 502});
      return new Response(JSON.stringify({ok: true, id: options.headers['Idempotency-Key'], alumnos: body.estudiantes.length, ficha: FICHA}), {headers: {'Content-Type': 'application/json'}});
    }
    throw new Error('Ruta inesperada: ' + path);
  };
  // jsdom no navega: se registra la URL a la que el celular iría (abre la aplicación de WhatsApp).
  const NAVIGATE = 'function navigateTo(url) { window.location.href = url; }';
  const source = readFileSync(new URL('../public/js/inscripcion.js',import.meta.url),'utf8');
  assert.ok(source.includes(NAVIGATE));
  window.recordNavigation = href => navigations.push(href);
  window.eval(source.replace(NAVIGATE, 'function navigateTo(url) { window.recordNavigation(url); }'));
  doc.querySelector('#whatsapp-open').addEventListener('click',e=>e.preventDefault());
  doc.querySelector('#new').click();
  doc.querySelector('#count').value='2';
  doc.querySelector('#quantity-form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  const fill=(selector,value,event='input')=>{const el=doc.querySelector(selector);el.value=value;el.dispatchEvent(new window.Event(event,{bubbles:true}));};
  for(let i=0;i<2;i++){
    const root=`#students fieldset:nth-child(${i+1})`;
    fill(root+' [data-key=nombre]',`ESTUDIANTE ${i+1}`);fill(root+' [data-key=dni]',`0012345${i}`);
    fill(root+' [data-key=nivel]','Primaria','change');fill(root+' [data-key=grado]','1.º');
  }
  fill('#primary [data-key=dni]','00012345');fill('#primary [data-key=celular]','900000000');
  if (fatherDni) {fill('#secondary [data-key=dni]',fatherDni);fill('#secondary [data-key=celular]','911111111');}
  fill('[name=correo]','prueba@example.com');fill('[name=direccion]','Dirección de demostración');
  doc.querySelector('[name=consentimiento]').checked = consent;
  return {dom,doc,fill,submissions,tabs,opened,navigations};
}
async function submit(doc, expectedStatus){
  const buttons = doc.querySelectorAll('.action-area button');
  assert.equal(buttons.length, 1);
  buttons[0].click();
  await waitFor(doc, expectedStatus);
}
async function waitFor(doc, expectedStatus){
  const status = doc.querySelector('#status');
  for (let i = 0; i < 100 && !expectedStatus.test(status.textContent); i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.match(status.textContent, expectedStatus);
}
const label = doc => doc.querySelector('#submit-label').textContent;
const dialog = doc => doc.querySelector('#whatsapp');

for (const url of ['http://localhost:3000', 'https://matriculas.example']) {
  test(`computadora (${url}): un clic guarda y abre WhatsApp Web en el chat del colegio con el mensaje y el enlace a la ficha`, async t => {
    const {dom, doc, submissions, tabs, opened, navigations} = setup({url});
    t.after(() => dom.window.close());
    await submit(doc, SAVED);
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0].body.estudiantes.length, 2);
    assert.match(submissions[0].headers['Idempotency-Key'], /^[0-9a-f-]{36}$/);
    assert.equal(doc.querySelector('#primary [data-key=nombre]').value,'CONTACTO CONSULTADO');
    assert.deepEqual(submissions[0].body.contactos.map(c=>[c.parentesco,c.dni,c.celular]),[['Madre','00012345','900000000'],['Padre','00054321','911111111']]);
    // La pestaña se abre dentro del clic (sin bloqueo) y se dirige al chat cuando Google confirma.
    assert.equal(opened.length, 1);
    assert.equal(opened[0].href, '');
    assert.equal(tabs.length, 1);
    assert.match(tabs[0].location.href, WEB_CHAT);
    assert.equal(tabs[0].opener, null, 'WhatsApp no recibe acceso a la página del portal');
    assert.equal(textOf(tabs[0].location.href), `Hola, envío la ficha de matrícula 2027 de ESTUDIANTE 1 (1.º Primaria) y ESTUDIANTE 2 (1.º Primaria).\nFicha PDF: ${FICHA}`);
    assert.equal(navigations.length, 0);
    assert.equal(label(doc), 'Abrir WhatsApp');
    assert.equal(dialog(doc).open, true);
    assert.match(doc.querySelector('#whatsapp-help').textContent, /Se abrió WhatsApp con el chat del colegio \(\+51 901 648 212\)/);
    assert.equal(doc.querySelector('#whatsapp-open').href, tabs[0].location.href);
    assert.equal(doc.querySelector('#whatsapp-open').target, '_blank');
    assert.equal(doc.querySelector('#whatsapp-pdf').href, FICHA);
    assert.equal(doc.querySelector('#whatsapp-app-wrap').hidden, false);
    assert.match(doc.querySelector('#whatsapp-app').href, /^whatsapp:\/\/send\?phone=51901648212&text=/);
    assert.equal(doc.querySelector('#delivery').hidden, false);
    assert.equal(doc.querySelector('#pdf-link').href, FICHA);
    assert.match(doc.querySelector('#whatsapp-chat').href, WEB_CHAT);
    // El botón principal vuelve a abrir el chat sin repetir la matrícula.
    doc.querySelector('#whatsapp-open').click();
    assert.equal(dialog(doc).open, false);
    await submit(doc, SAVED);
    assert.equal(submissions.length, 1, 'no repite la matrícula');
    assert.equal(opened.length, 2);
    assert.match(opened[1].href, WEB_CHAT);
    assert.equal(opened[1].features, 'noopener');
    assert.equal(dialog(doc).open, true);
  });
}
test('si el navegador bloquea la pestaña, el cuadro ofrece Abrir WhatsApp', async t => {
  const {dom, doc, submissions, tabs} = setup({popupBlocked: true});
  t.after(() => dom.window.close());
  await submit(doc, /Matrícula guardada\. Pulsa Abrir WhatsApp/);
  assert.equal(submissions.length, 1);
  assert.equal(tabs.length, 0);
  assert.equal(dialog(doc).open, true);
  assert.match(doc.querySelector('#whatsapp-help').textContent, /^Pulsa Abrir WhatsApp/);
  assert.match(doc.querySelector('#whatsapp-open').href, WEB_CHAT);
});
test('celular: al guardar se abre la aplicación de WhatsApp en el chat del colegio', async t => {
  const {dom, doc, submissions, opened, navigations} = setup({url: 'https://matriculas.example', touch: true});
  t.after(() => dom.window.close());
  await submit(doc, SAVED);
  assert.equal(submissions.length, 1);
  assert.equal(opened.length, 0, 'en celular no se abren pestañas vacías');
  assert.equal(navigations.length, 1);
  assert.match(navigations[0], MOBILE_CHAT);
  assert.match(textOf(navigations[0]), new RegExp(`Ficha PDF: ${FICHA.replaceAll('.', '\\.')}$`));
  assert.equal(dialog(doc).open, true);
  assert.equal(doc.querySelector('#whatsapp-app-wrap').hidden, true);
  assert.match(doc.querySelector('#whatsapp-open').href, MOBILE_CHAT);
});
test('espera la confirmación de Google y bloquea envíos repetidos mientras guarda', async t => {
  const saved = Promise.withResolvers();
  const {dom, doc, submissions, tabs} = setup({beforeSave: () => saved.promise});
  t.after(() => { saved.resolve(); dom.window.close(); });
  await submit(doc, /Guardando matrícula/);
  const form = doc.querySelector('#enrollment');
  const button = doc.querySelector('.action-area button');
  const repeatSubmit = () => form.dispatchEvent(new dom.window.Event('submit', {bubbles:true, cancelable:true}));
  assert.equal(button.disabled, true);
  assert.equal(doc.querySelector('#back').disabled, true);
  repeatSubmit();
  assert.equal(submissions.length, 1);
  assert.equal(tabs[0].location.href, 'about:blank', 'no abre el chat antes de que Google confirme');
  assert.match(tabs[0].document.body.textContent, /Guardando la matrícula/);
  assert.equal(dialog(doc).open, false);
  saved.resolve();
  for (let i=0; i<100 && button.disabled; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(button.disabled, false);
  assert.equal(form.getAttribute('aria-busy'), 'false');
  assert.match(doc.querySelector('#status').textContent, SAVED);
  assert.match(tabs[0].location.href, WEB_CHAT);
  assert.equal(submissions.length, 1);
});
test('editar el formulario después de enviar cierra el cuadro y vuelve a Enviar matrícula', async t => {
  const {dom, doc, fill} = setup();
  t.after(() => dom.window.close());
  await submit(doc, SAVED);
  fill('[name=correo]', 'otro@example.com');
  assert.equal(label(doc), 'Enviar matrícula');
  assert.equal(dialog(doc).open, false);
  assert.equal(doc.querySelector('#delivery').hidden, true);
  assert.equal(doc.querySelector('#status').textContent, '');
});
test('un campo obligatorio vacío muestra por qué el botón no envía', async t => {
  const {dom, doc, submissions} = setup();
  t.after(() => dom.window.close());
  doc.querySelector('[name=correo]').value = '';
  await submit(doc, /Revisa el campo «Correo electrónico»/);
  assert.equal(submissions.length, 0);
});
test('sin la autorización de la Ley 29733 no se envía la matrícula', async t => {
  const {dom, doc, submissions} = setup({consent: false});
  t.after(() => dom.window.close());
  await submit(doc, /autorización de tratamiento de datos personales \(Ley N\.° 29733\)/);
  assert.equal(submissions.length, 0);
  doc.querySelector('[name=consentimiento]').checked = true;
  await submit(doc, SAVED);
  assert.equal(submissions.length, 1);
});
test('los términos se muestran al cargar el portal y no se cierran sin aceptar', async t => {
  const {dom, doc} = setup();
  t.after(() => dom.window.close());
  const terms = doc.querySelector('#terms');
  assert.equal(terms.open, false);
  doc.dispatchEvent(new dom.window.Event('portal:listo'));
  assert.equal(terms.open, true);
  assert.equal(doc.querySelector('#terms-continue').disabled, true);
  const cancel = new dom.window.Event('cancel', {cancelable: true});
  terms.dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented, true);
  const accept = doc.querySelector('#terms-accept');
  accept.checked = true;
  accept.dispatchEvent(new dom.window.Event('change'));
  assert.equal(doc.querySelector('#terms-continue').disabled, false);
  doc.querySelector('#terms-form').dispatchEvent(new dom.window.Event('submit', {cancelable: true}));
  assert.equal(dom.window.sessionStorage.getItem('terminos-aceptados'), '1');
});
test('ningún texto visible menciona al proveedor de DNI', async t => {
  const {dom, doc} = setup();
  t.after(() => dom.window.close());
  await submit(doc, SAVED);
  assert.doesNotMatch(doc.body.textContent, /apis\s*per/i);
});
test('si falla el registro no se abre WhatsApp, se cierra la pestaña y el reintento usa la misma clave', async t => {
  const {dom, doc, submissions, tabs} = setup({saveSucceeds: false});
  t.after(() => dom.window.close());
  await submit(doc, /Google Sheets no confirmó/);
  await submit(doc, /Google Sheets no confirmó/);
  assert.equal(submissions.length, 2);
  assert.equal(submissions[0].headers['Idempotency-Key'], submissions[1].headers['Idempotency-Key']);
  assert.equal(doc.querySelector('#delivery').hidden, true);
  assert.equal(tabs.length, 2);
  assert.ok(tabs.every(tab => tab.closed && tab.location.href === 'about:blank'));
  assert.equal(doc.querySelector('#whatsapp').open, false);
});
test('el formulario muestra siempre los datos de la madre y del padre', async t => {
  const {dom, doc} = setup();
  t.after(() => dom.window.close());
  assert.deepEqual([...doc.querySelectorAll('.contact legend')].map(l => l.textContent), ['Datos de la madre', 'Datos del padre']);
  assert.equal(doc.querySelector('#additional'), null);
  assert.equal(doc.querySelector('#secondary').hidden, false);
  for (const field of doc.querySelectorAll('#secondary [data-key=dni], #secondary [data-key=celular]')) {
    assert.equal(field.required, true);
    assert.equal(field.disabled, false);
  }
});
test('sin los datos del padre no se envía la matrícula', async t => {
  const {dom, doc, submissions} = setup({fatherDni: ''});
  t.after(() => dom.window.close());
  await submit(doc, /Revisa el campo «DNI» \(Datos del padre\)/);
  assert.equal(submissions.length, 0);
});
test('la madre y el padre no pueden tener el mismo DNI', async t => {
  const {dom, doc, submissions} = setup({fatherDni: '00012345'});
  t.after(() => dom.window.close());
  await submit(doc, /no pueden tener el mismo DNI/);
  assert.equal(submissions.length, 0);
});
