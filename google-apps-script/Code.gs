// Instalar como script vinculado al Google Sheet indicado.
// Propiedades del script: BACKEND_SECRET (misma clave que .env).
const SHEET_ID = '1sN5DaUygQIv3lwXmCOyZjHo--saJAkkYYlA-DkXW5iQ';
const AUDIT = 'REGISTROS WEB';
// Carpeta privada de Drive con las fichas PDF. Debe estar «Restringida»: solo el personal del colegio.
const FOLDER_ID = '1St3pzdAjdf5ApQUZukUqbNPUw83fqdab';
const PDF_COLUMN = 9;

// Archiva la ficha PDF en la carpeta privada y anota el enlace en REGISTROS WEB (columna I).
// Nunca impide el registro: si falla, queda el motivo en la celda y se reintenta en el siguiente envío.
function archivePdf(log, logRow, body) {
  if (typeof body.pdf !== 'string' || !body.pdf || body.pdf.length > 7000000) return;
  const cell = log.getRange(logRow, PDF_COLUMN);
  if (String(cell.getValue()).indexOf('https://') === 0) return;
  try {
    if (log.getRange(1, PDF_COLUMN).getValue() === '') log.getRange(1, PDF_COLUMN).setValue('FICHA PDF (DRIVE)');
    const folder = DriveApp.getFolderById(FOLDER_ID);
    const access = folder.getSharingAccess();
    if (access === DriveApp.Access.ANYONE || access === DriveApp.Access.ANYONE_WITH_LINK) {
      cell.setValue('NO GUARDADA: la carpeta de fichas es pública. Cámbiala a «Restringido».');
      return;
    }
    const bytes = Utilities.base64Decode(body.pdf);
    if (String.fromCharCode.apply(null, bytes.slice(0, 5)) !== '%PDF-') throw new Error('El archivo no es un PDF.');
    const name = /^matricula-2027[a-z0-9-]*\.pdf$/.test(body.fileName || '') ? body.fileName : 'matricula-2027-' + body.id.slice(0, 8) + '.pdf';
    const existing = folder.getFilesByName(name);
    const file = existing.hasNext() ? existing.next() : folder.createFile(Utilities.newBlob(bytes, 'application/pdf', name));
    cell.setValue(file.getUrl());
  } catch (error) {
    cell.setValue('NO GUARDADA: ' + (error.message || error));
  }
}

function doPost(e) {
  let lock;
  const reply = value => ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
  try {
    const body = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('BACKEND_SECRET');
    if (!secret || body.secret !== secret) return reply({ok:false,error:'Acceso no autorizado.'});
    if (!/^[0-9a-f-]{36}$/i.test(body.id || '')) throw new Error('Solicitud inválida.');
    // Lectura para el enlace de la ficha PDF: solo solicitudes registradas por completo.
    if (body.action === 'ficha') {
      const audit = SpreadsheetApp.openById(SHEET_ID).getSheetByName(AUDIT);
      const id = body.id.toLowerCase();
      const found = audit ? audit.getDataRange().getValues().find((row,i)=>i>0 && String(row[0]).toLowerCase()===id && row[2]==='COMPLETO') : null;
      return reply(found ? {ok:true,data:JSON.parse(found[7])} : {ok:false,status:404,error:'No se encontró la matrícula.'});
    }
    const data = body.data;
    if (!data || !['nuevo','promovido'].includes(data.tipo) || !Array.isArray(data.estudiantes) || !data.estudiantes.length || data.estudiantes.length>50 || !Array.isArray(data.contactos) || !data.contactos.length || data.contactos.length>2) throw new Error('Datos inválidos.');
    const clean = v => /^[=+@-]/.test(String(v || '')) ? "'"+v : String(v || '');
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    const book = SpreadsheetApp.openById(SHEET_ID);
    let log = book.getSheetByName(AUDIT);
    if (!log) {
      log = book.insertSheet(AUDIT);
      log.appendRow(['ID','FECHA','ESTADO','TIPO','CORREO','DIRECCIÓN','OCUPACIÓN','DATOS COMPLETOS JSON','FICHA PDF (DRIVE)']);
      log.setFrozenRows(1);
    }
    const records = log.getDataRange().getValues();
    const previous = records.findIndex((row,i)=>i>0 && row[0]===body.id);
    const json = JSON.stringify(data);
    if(previous>=0 && records[previous][7]!==json) return reply({ok:false,status:409,error:'El identificador corresponde a otra solicitud.'});
    if(previous>=0 && records[previous][2]==='COMPLETO') {
      archivePdf(log, previous+1, body);
      return reply({ok:true,id:body.id});
    }
    const planned = [];
    const occupied = {};
    for (const s of data.estudiantes) {
      const digit = String(s.grado).match(/^([1-6])\.º$/);
      if(!digit || !['Primaria','Secundaria'].includes(s.nivel) || (s.nivel==='Secundaria' && +digit[1]>5) || !/^\d{8}$/.test(s.dni)) throw new Error('Estudiante inválido.');
      const tab = digit[1]+'° '+s.nivel.toUpperCase();
      const sheet = book.getSheetByName(tab);
      if (!sheet) throw new Error('No se encontró la pestaña '+tab+'.');
      const last = Math.max(25,sheet.getLastRow());
      const values = sheet.getRange(6,3,last-5,3).getDisplayValues();
      const notes = sheet.getRange(6,3,last-5,1).getNotes();
      const duplicate = values.findIndex(row=>row[2]===s.dni);
      if(duplicate>=0 && notes[duplicate][0]!==body.id) return reply({ok:false,status:409,error:'El DNI '+s.dni+' ya está registrado en '+tab+'. Contacta al colegio para corregirlo.'});
      occupied[tab] = occupied[tab] || new Set();
      let index = duplicate>=0?duplicate:values.findIndex((row,i)=>!row[0]&&!row[2]&&!occupied[tab].has(i));
      if(index<0) throw new Error('No quedan filas libres en '+tab+'. El colegio debe ampliar la plantilla.');
      occupied[tab].add(index);
      planned.push({sheet,row:index+6,s});
    }
    const logRow = previous>=0?previous+1:log.getLastRow()+1;
    if(previous<0) log.getRange(logRow,1,1,8).setValues([[body.id,new Date(),'PENDIENTE',data.tipo,clean(data.correo),clean(data.direccion),clean(data.ocupacion),json]]);
    SpreadsheetApp.flush();
    const mother = data.contactos.find(c=>c.parentesco==='Madre');
    const father = data.contactos.find(c=>c.parentesco==='Padre');
    const others = data.contactos.filter(c=>c.parentesco==='Apoderado/a');
    for (const {sheet,row,s} of planned) {
      // B:L. Nunca modificar las columnas M en adelante (control de pagos).
      const left = mother || others[0];
      const right = father || others[mother?0:1];
      const name = c=>c?(c.parentesco==='Apoderado/a'?'Apoderado/a: ':'')+c.nombre:'';
      // La nota permite recuperar una escritura interrumpida sin duplicar filas.
      sheet.getRange(row,3).setNote(body.id);
      sheet.getRange(row,2,1,11).setNumberFormat('@').setValues([[
        String(row-5),clean(s.nombre),clean(s.grado),s.dni,clean(s.procedencia),clean(name(left)),left?left.celular:'',clean(name(right)),right?right.celular:'',clean(data.direccion),clean(data.correo)
      ]]);
    }
    log.getRange(logRow,3).setValue('COMPLETO');
    SpreadsheetApp.flush();
    archivePdf(log, logRow, body);
    return reply({ok:true,id:body.id});
  } catch (error) {
    return reply({ok:false,error:error.message||'No se pudo guardar la matrícula.'});
  } finally {if(lock && lock.hasLock()) lock.releaseLock();}
}
