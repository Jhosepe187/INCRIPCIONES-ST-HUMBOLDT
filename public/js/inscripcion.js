'use strict';

const $ = selector => document.querySelector(selector);
const quantity = $('#quantity');
const count = $('#count');
const students = $('#students');
const drafts = { nuevo: [], promovido: [] };
const grades = {
  Primaria: ['1.º', '2.º', '3.º', '4.º', '5.º', '6.º'],
  Secundaria: ['1.º', '2.º', '3.º', '4.º', '5.º']
};

function fields(template, prefix) {
  const fragment = $(template).content.cloneNode(true);
  for (const input of fragment.querySelectorAll('[data-key]')) {
    input.name = prefix + '[' + input.dataset.key + ']';
  }
  return fragment.firstElementChild;
}

function createStudent(index) {
  const group = fields('#student-template', 'estudiantes[' + index + ']');
  group.querySelector('legend').textContent = 'Datos del estudiante ' + (index + 1);
  const level = group.querySelector('[data-key=nivel]');
  const grade = group.querySelector('[data-key=grado]');
  level.addEventListener('change', () => {
    const options = grades[level.value] || [];
    grade.replaceChildren(new Option(options.length ? 'Selecciona el grado' : 'Primero elige el nivel', ''));
    options.forEach(value => grade.add(new Option(value, value)));
    grade.disabled = !options.length;
  });
  return group;
}

function showRegistration(route, total) {
  const records = drafts[route];
  while (records.length < total) records.push(createStudent(records.length));
  students.replaceChildren(...records.slice(0, total));
  const isNew = route === 'nuevo';
  $('#payment').textContent = isNew ? 'Alumno nuevo · Inscripción y matrícula' : 'Alumno promovido · Solo matrícula';
  $('#form-title').textContent = isNew ? 'Ficha de inscripción' : 'Ficha de matrícula';
  $('#enrollment').dataset.tipo = route;
  resetDelivery();
  $('#home').hidden = true;
  $('#registration').hidden = false;
  window.scrollTo(0, 0);
  $('#form-title').focus({ preventScroll: true });
}

function updateStepper() {
  $('#less').disabled = count.valueAsNumber <= 1;
  $('#more').disabled = count.valueAsNumber >= Number(count.max);
}

const quantities = { nuevo: 1, promovido: 1 };
let selectedRoute;

function chooseQuantity(route) {
  selectedRoute = route;
  count.value = quantities[route];
  $('.route').textContent = 'Alumno ' + route;
  $('.dialog-icon use').setAttribute('href', route === 'nuevo' ? '#person' : '#cap');
  updateStepper();
  quantity.showModal();
}

$('#new').onclick = () => chooseQuantity('nuevo');
$('#returning').onclick = () => chooseQuantity('promovido');
$('.close').onclick = () => quantity.close();
count.oninput = updateStepper;
$('#less').onclick = () => { count.stepDown(); updateStepper(); };
$('#more').onclick = () => { count.stepUp(); updateStepper(); };
updateStepper();

$('#quantity-form').onsubmit = event => {
  event.preventDefault();
  quantity.close();
  quantities[selectedRoute] = count.valueAsNumber;
  showRegistration(selectedRoute, count.valueAsNumber);
};
$('#back').onclick = () => {
  const isNew = $('#enrollment').dataset.tipo === 'nuevo';
  $('#registration').hidden = true;
  $('#home').hidden = false;
  $(isNew ? '#new' : '#returning').focus();
  window.scrollTo(0, 0);
};

// Los datos de la madre y del padre son obligatorios: siempre se muestran los dos.
$('#primary').append(fields('#contact-template', 'contactos[0]'));
$('#secondary').append(fields('#contact-template', 'contactos[1]'));

// Términos y condiciones: se muestran al terminar la pantalla de carga y no se cierran sin aceptar.
const terms = $('#terms');
const termsAccept = $('#terms-accept');
function termsAccepted() {
  try { return sessionStorage.getItem('terminos-aceptados') === '1'; } catch { return false; }
}
function showTerms() {
  if (!termsAccepted() && !terms.open) terms.showModal();
}
termsAccept.onchange = () => { $('#terms-continue').disabled = !termsAccept.checked; };
terms.addEventListener('cancel', event => { if (!termsAccepted()) event.preventDefault(); });
$('#terms-form').onsubmit = () => {
  try { sessionStorage.setItem('terminos-aceptados', '1'); } catch { /* sin almacenamiento: se acepta solo en esta vista */ }
};
document.addEventListener('portal:listo', showTerms);
if (!$('#loader')) showTerms();
document.querySelectorAll('[data-open]').forEach(button => {
  button.onclick = () => {
    const dialog = document.getElementById(button.dataset.open);
    if (dialog === terms) { termsAccept.checked = true; $('#terms-continue').disabled = false; }
    if (!dialog.open) dialog.showModal();
  };
});

// Consultas desde el servidor: el token del servicio de DNI nunca llega al navegador.
const dniCache = new Map();
const lookupTasks = new Map();
function showAddress() {
  $('#address-field').hidden=false;
  $('#enrollment').elements.direccion.disabled=false;
  $('#enrollment').elements.direccion.required=true;
}
function setupContact(group, role, title) {
  const dni=group.querySelector('[data-key=dni]');
  const name=group.querySelector('[data-key=nombre]');
  const output=group.querySelector('.lookup-name');
  const status=group.querySelector('.lookup-status');
  const manual=group.querySelector('.manual-contact');
  group.querySelector('legend').textContent=title;
  group.querySelector('[data-key=parentesco]').value=role;
  group.dataset.persona=role==='Madre'?'de la madre':'del padre';
  let timer, sequence=0;
  async function lookup(value, version) {
    status.textContent='Consultando DNI…';
    const task=(async()=>{
      try {
        const person=dniCache.get(value)||await (await request('/api/dni',{dni:value})).json();
        dniCache.set(value,person);
        if(sequence!==version || dni.value!==value)return;
        name.value=person.nombre;
        output.textContent=person.nombre;output.hidden=false;
        manual.hidden=true;manual.open=false;name.required=false;
        status.textContent='Nombres completados.';
        if(person.direccion && !$('#enrollment').elements.direccion.value)$('#enrollment').elements.direccion.value=person.direccion;
        showAddress();
      }catch(error){
        if(sequence!==version || dni.value!==value)return;
        status.textContent=error.message;
        manual.hidden=false;manual.open=true;name.required=true;
        showAddress();
      }
    })();
    lookupTasks.set(group,task);
    await task;
    if(lookupTasks.get(group)===task)lookupTasks.delete(group);
  }
  dni.addEventListener('input',()=>{
    clearTimeout(timer);sequence++;
    name.value='';name.required=false;output.hidden=true;manual.hidden=true;manual.open=false;
    status.textContent='Los nombres se completarán al ingresar los 8 dígitos del DNI.';
    if(/^\d{8}$/.test(dni.value)) {
      const value=dni.value,version=sequence;
      timer=setTimeout(()=>lookup(value,version),450);
    }
  });
  group.lookupNow=()=>{
    clearTimeout(timer);
    if(!name.value && /^\d{8}$/.test(dni.value) && !lookupTasks.has(group))return lookup(dni.value,sequence);
    return lookupTasks.get(group);
  };
}
setupContact($('#primary'),'Madre','Datos de la madre');
setupContact($('#secondary'),'Padre','Datos del padre');
async function ensureFamily() {
  const groups=[$('#primary'),$('#secondary')];
  const [motherDni,fatherDni]=groups.map(group=>group.querySelector('[data-key=dni]'));
  if(motherDni.value && motherDni.value===fatherDni.value) {
    $('#status').textContent='La madre y el padre no pueden tener el mismo DNI. Revisa los datos del padre.';
    fatherDni.focus();
    return false;
  }
  await Promise.all(groups.map(group=>group.lookupNow()));
  for(const group of groups) {
    if(!group.querySelector('[data-key=nombre]').value.trim()) {
      $('#status').textContent=`Consulta el DNI ${group.dataset.persona} o completa sus nombres manualmente.`;
      const manual = group.querySelector('.manual-contact');
      if (!manual.hidden) {
        manual.open = true;
        group.querySelector('[data-key=nombre]').focus();
      } else {
        group.querySelector('[data-key=dni]').focus();
      }
      return false;
    }
  }
  showAddress();
  return validateForm();
}

function validateForm() {
  const form = $('#enrollment');
  if (form.reportValidity()) return true;
  const field = [...form.elements].find(el => el.matches('input,select') && el.willValidate && !el.validity.valid);
  const label = field?.labels?.[0]?.firstChild?.textContent.trim();
  // Indica de quién es el campo (estudiante, madre o padre) cuando hay varios iguales.
  const owner = field?.closest('fieldset')?.querySelector('legend')?.textContent;
  $('#status').textContent = field?.name === 'consentimiento'
    ? 'Marca la autorización de tratamiento de datos personales (Ley N.° 29733) para enviar la matrícula.'
    : label
    ? `Revisa el campo «${label}»${owner ? ` (${owner})` : ''}. ${field.validationMessage}`
    : 'Revisa los campos obligatorios del formulario.';
  return false;
}

function readEnrollment() {
  const readGroup = group => Object.fromEntries([...group.querySelectorAll('[data-key]')].map(field => [field.dataset.key, field.value.trim()]));
  return {
    tipo: $('#enrollment').dataset.tipo,
    estudiantes: [...students.children].map(readGroup),
    contactos: [readGroup($('#primary')), readGroup($('#secondary'))],
    correo: $('#enrollment').elements.correo.value.trim(),
    direccion: $('#enrollment').elements.direccion.value.trim(),
    ocupacion: $('#enrollment').elements.ocupacion.value.trim()
  };
}
function setBusy(value) {
  $('#enrollment').setAttribute('aria-busy', String(value));
  $('#enrollment').querySelectorAll('input,select,button').forEach(el => {
    if(value) {el.dataset.wasDisabled=String(el.disabled); el.disabled=true;}
    else {el.disabled=el.dataset.wasDisabled==='true'; delete el.dataset.wasDisabled;}
  });
  $('#back').disabled=value;
}
async function request(path, data, headers = {}) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(path === '/api/dni' ? 18000 : 65000)
    });
  } catch (error) {
    const message = error.name === 'TimeoutError'
      ? 'El servidor tardó demasiado en responder. Puedes volver a intentar con los datos del formulario.'
      : 'No se pudo contactar al servidor de matrículas. Revisa tu conexión a internet y vuelve a intentar.';
    throw new Error(message);
  }
  if(!response.ok) {
    const result=await response.json().catch(()=>({}));
    throw new Error(result.error || 'No se pudo completar la operación. Intenta nuevamente.');
  }
  return response;
}
// ---- Entrega de la ficha por WhatsApp ----
// Un solo clic en «Enviar matrícula»:
// 1. Se guarda la matrícula en Google Sheets.
// 2. El servidor devuelve un enlace firmado a la ficha PDF (sin datos personales en la URL).
// 3. Se abre WhatsApp en el chat del colegio con el mensaje y el enlace a la ficha ya escritos:
//    la familia solo pulsa Enviar. Ninguna web puede adjuntar archivos dentro de WhatsApp,
//    por eso la ficha viaja como enlace y el colegio la abre desde el chat.
// En computadora la pestaña se abre en el mismo clic (antes de esperar a Google) para que el
// navegador no la bloquee; en celular se abre la aplicación de WhatsApp al terminar de guardar.
// WhatsApp nunca envía nada solo: el mensaje sale cuando la familia pulsa Enviar.
const SCHOOL_PHONE = '51901648212';
const SCHOOL_PHONE_LABEL = '+51 901 648 212';
const LABEL_SUBMIT = 'Enviar matrícula';
const LABEL_SEND = 'Abrir WhatsApp';
const whatsappDialog = $('#whatsapp');

// Datos en memoria: nunca guardar DNI o contactos en localStorage.
let submission = null; // {fingerprint, id, ficha}
let delivery = null; // {message, url}
let busy = false;

const touchDevice = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches);
// En celular se navega en la misma pestaña: así se abre la aplicación de WhatsApp.
function navigateTo(url) { window.location.href = url; }

function whatsappMessage(data, ficha) {
  const alumnos = data.estudiantes.map(s => `${s.nombre} (${s.grado} ${s.nivel})`);
  const lista = alumnos.length > 1 ? `${alumnos.slice(0, -1).join(', ')} y ${alumnos.at(-1)}` : alumnos[0];
  return `Hola, envío la ficha de matrícula 2027 de ${lista}.\nFicha PDF: ${ficha}`;
}
// Computadora: WhatsApp Web abre directo el chat. Celular: wa.me abre la aplicación.
function chatUrl(message) {
  const text = encodeURIComponent(message);
  return touchDevice()
    ? `https://wa.me/${SCHOOL_PHONE}?text=${text}`
    : `https://web.whatsapp.com/send?phone=${SCHOOL_PHONE}&text=${text}`;
}

// Abre la pestaña de WhatsApp dentro del clic; se dirige al chat cuando Google confirma.
function openPendingTab() {
  if (touchDevice()) return null;
  const tab = window.open('', '_blank');
  if (!tab) return null;
  try {
    tab.document.title = 'Abriendo WhatsApp…';
    tab.document.body.style.cssText = 'font:16px/1.5 system-ui,sans-serif;padding:2rem;color:#353292';
    tab.document.body.textContent = 'Guardando la matrícula y abriendo el chat del colegio en WhatsApp…';
  } catch { /* la pestaña sigue sirviendo aunque no se pueda escribir el aviso */ }
  return tab;
}
function closeTab(tab) {
  try { tab?.close(); } catch { /* ya estaba cerrada */ }
}

function resetDelivery() {
  delivery = null;
  if (whatsappDialog.open) whatsappDialog.close();
  $('#delivery').hidden = true;
  $('#submit-label').textContent = LABEL_SUBMIT;
  $('#status').textContent = '';
}
$('#enrollment').addEventListener('input', resetDelivery);
$('#enrollment').addEventListener('change', resetDelivery);

function prepareDelivery(data, ficha) {
  const message = whatsappMessage(data, ficha);
  delivery = {message, url: chatUrl(message)};
  for (const link of [$('#whatsapp-chat'), $('#whatsapp-open')]) link.href = delivery.url;
  $('#whatsapp-app').href = `whatsapp://send?phone=${SCHOOL_PHONE}&text=${encodeURIComponent(message)}`;
  // En celular wa.me ya abre la aplicación; en computadora se ofrece WhatsApp de escritorio.
  $('#whatsapp-app-wrap').hidden = touchDevice();
  for (const link of [$('#pdf-link'), $('#whatsapp-pdf')]) link.href = ficha;
  $('#delivery').hidden = false;
  $('#submit-label').textContent = LABEL_SEND;
}

// Devuelve true si WhatsApp se abrió (o se está abriendo) sin otro toque.
function openWhatsApp(tab) {
  if (tab && !tab.closed) {
    tab.opener = null;
    tab.location.href = delivery.url;
    return true;
  }
  if (touchDevice()) {
    navigateTo(delivery.url);
    return true;
  }
  return false;
}

function showSendDialog(opened) {
  $('#whatsapp-help').textContent = opened
    ? `Se abrió WhatsApp con el chat del colegio (${SCHOOL_PHONE_LABEL}), el mensaje y el enlace a la ficha PDF. Solo pulsa Enviar. Si no se abrió, pulsa Abrir WhatsApp.`
    : `Pulsa Abrir WhatsApp: se abrirá el chat del colegio (${SCHOOL_PHONE_LABEL}) con el mensaje y el enlace a la ficha PDF. Solo tendrás que pulsar Enviar.`;
  if (!whatsappDialog.open) whatsappDialog.showModal();
  $('#status').textContent = opened
    ? 'Matrícula guardada. Pulsa Enviar en WhatsApp para entregar la ficha al colegio.'
    : 'Matrícula guardada. Pulsa Abrir WhatsApp y luego Enviar para entregar la ficha al colegio.';
}

$('#whatsapp-open').addEventListener('click', () => {
  // Es un enlace normal: el navegador abre el chat sin bloquearlo.
  whatsappDialog.close();
  $('#status').textContent = 'Matrícula guardada. Pulsa Enviar en WhatsApp para entregar la ficha al colegio.';
});

$('#enrollment').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  if (delivery) {
    // Ya está guardada: el botón principal vuelve a abrir el chat del colegio.
    if (touchDevice()) navigateTo(delivery.url);
    else window.open(delivery.url, '_blank', 'noopener');
    showSendDialog(true);
    return;
  }
  $('#status').textContent = '';
  if (!validateForm()) return;
  busy = true;
  let controlsLocked = false;
  // Debe abrirse antes de cualquier espera para que el navegador no la bloquee.
  const tab = openPendingTab();
  try {
    $('#status').textContent = 'Verificando los datos de contacto…';
    $('#back').disabled = true;
    if (!await ensureFamily()) { closeTab(tab); return; }
    setBusy(true);
    controlsLocked = true;
    const data = readEnrollment();
    const fingerprint = JSON.stringify(data);
    if (submission?.fingerprint !== fingerprint) submission = {fingerprint, id: crypto.randomUUID()};
    if (!submission.ficha) {
      $('#status').textContent = 'Guardando matrícula y preparando WhatsApp…';
      const response = await request('/api/matriculas', data, {'Idempotency-Key': submission.id});
      const result = await response.json().catch(() => ({}));
      if (!result.ok || typeof result.ficha !== 'string' || !/^https?:\/\//.test(result.ficha)) {
        throw new Error('No se recibió el enlace de la ficha. Vuelve a pulsar Enviar matrícula.');
      }
      submission.ficha = result.ficha;
    }
    // Un solo clic: en cuanto Google Sheets confirma el registro se abre WhatsApp.
    prepareDelivery(data, submission.ficha);
    showSendDialog(openWhatsApp(tab));
  } catch (error) {
    closeTab(tab);
    $('#status').textContent = error.message;
  } finally {
    if (controlsLocked) setBusy(false);
    else $('#back').disabled = false;
    busy = false;
  }
};
