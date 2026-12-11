import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import {fileURLToPath} from 'node:url';
import {validate} from './validation.js';
import {createPdf} from './pdf.js';
import {lookupDni} from './dni.js';
import {fichaUrl,verifyFicha,fichaFileName} from './ficha.js';

export function createApp({save=saveToSheets,lookup=lookupDni,load=loadFromSheets}={}) {
  const app=express();
  app.disable('x-powered-by');
  // En Vercel la app corre detrás de su proxy: así req.protocol, req.ip y la comprobación de origen usan los datos reales del visitante.
  if (process.env.VERCEL) app.set('trust proxy', 1);
  app.use(helmet({contentSecurityPolicy:{directives:{'upgrade-insecure-requests':null}}, strictTransportSecurity:process.env.NODE_ENV==='production'?undefined:false}));
  app.use(express.json({limit:'128kb'}));
  app.use('/api',rateLimit({windowMs:60000,limit:30,standardHeaders:'draft-8',legacyHeaders:false}));
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    const origin=req.get('origin');
    if (origin && origin!==`${req.protocol}://${req.get('host')}`) return res.status(403).json({error:'Origen no permitido.'});
    next();
  });
  app.post('/api/dni',rateLimit({windowMs:60000,limit:10,standardHeaders:'draft-8',legacyHeaders:false}),async(req,res,next)=>{
    try{if(!/^\d{8}$/.test(req.body?.dni||''))return res.status(400).json({error:'El DNI debe tener 8 dígitos.'});res.json(await lookup(req.body.dni));}catch(error){next(error);}
  });
  app.post('/api/pdf',async(req,res,next)=>{
    try {const data=validate(req.body); const pdf=await createPdf(data); res.type('pdf').attachment('matricula-2027.pdf').send(pdf);} catch(e){next(e);}
  });
  app.post('/api/matriculas',async(req,res,next)=>{
    try {
      const data=validate(req.body);
      const id=req.get('Idempotency-Key');
      if(!/^[0-9a-f-]{36}$/i.test(id||'')) return res.status(400).json({error:'Falta el identificador de envío.'});
      // Generar la ficha antes de guardar garantiza que el enlace funcionará después.
      // La misma ficha se archiva en la carpeta privada de Drive del colegio.
      const pdf=await createPdf(data);
      await save(data,id,pdf);
      // El enlace va dentro del mensaje de WhatsApp: el colegio abre la ficha sin que la familia adjunte nada.
      const base=process.env.PUBLIC_URL||`${req.protocol}://${req.get('host')}`;
      res.json({ok:true,id,alumnos:data.estudiantes.length,ficha:fichaUrl(base,id)});
    }catch(e){next(e);}
  });
  app.get('/api/ficha/:id/:firma',async(req,res,next)=>{
    try {
      if(!verifyFicha(req.params.id,req.params.firma)) return res.status(404).json({error:'El enlace de la ficha no es válido.'});
      const data=validate(await load(req.params.id.toLowerCase()));
      const pdf=await createPdf(data);
      res.set('X-Robots-Tag','noindex, nofollow');
      res.type('pdf').set('Content-Disposition',`inline; filename="${fichaFileName(data)}"`).send(pdf);
    }catch(e){next(e);}
  });
  // Solo se publica la carpeta public/: el código del servidor, .env y los scripts quedan fuera.
  app.use(express.static(fileURLToPath(new URL('../public/',import.meta.url)),{dotfiles:'ignore'}));
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.status?error.message:'No se pudo completar la operación. Intenta nuevamente.'}));
  return app;
}
async function callSheets(payload) {
  if(!process.env.GOOGLE_SCRIPT_URL || !process.env.GOOGLE_SCRIPT_SECRET) {
    const e=new Error('Falta activar la conexión con Google Sheets en el servidor.'); e.status=503; throw e;
  }
  const response=await fetch(process.env.GOOGLE_SCRIPT_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:process.env.GOOGLE_SCRIPT_SECRET,...payload}),signal:AbortSignal.timeout(55000)});
  if(!response.ok) throw new Error();
  return response.json();
}
async function saveToSheets(data,id,pdf) {
  try {
    const fileName=fichaFileName(data).replace(/\.pdf$/,`-${id.slice(0,8).toLowerCase()}.pdf`);
    const result=await callSheets({id,data,...(pdf?{pdf:pdf.toString('base64'),fileName}:{})});
    if(!result.ok) {const e=new Error(result.error||'Google Sheets no confirmó el registro.');e.status=result.status===409?409:502;throw e;}
  } catch(e) { if(e.status) throw e; const err=new Error('Google Sheets no confirmó el envío. Puedes reintentar sin duplicar la solicitud.');err.status=502;throw err; }
}
// Lee la solicitud completa guardada en REGISTROS WEB para regenerar la ficha del enlace.
async function loadFromSheets(id) {
  let result;
  try { result=await callSheets({action:'ficha',id}); }
  catch(e) { if(e.status) throw e; const err=new Error('No se pudo leer la ficha en Google Sheets. Intenta nuevamente.');err.status=502;throw err; }
  if(!result.ok) {const e=new Error(result.status===404?'No se encontró la matrícula de este enlace.':'No se pudo leer la ficha en Google Sheets.');e.status=result.status===404?404:502;throw e;}
  return result.data;
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.PORT)||3000;
  createApp().listen(port,process.env.HOST||'127.0.0.1',()=>console.log('Matrículas: http://localhost:'+port))
    .on('error',error=>{
      if(error.code!=='EADDRINUSE')throw error;
      console.error(`El puerto ${port} ya está en uso: probablemente el servidor ya está abierto en otra terminal. Ciérrala (Ctrl+C) o abre http://localhost:${port}.`);
      process.exit(1);
    });
}
