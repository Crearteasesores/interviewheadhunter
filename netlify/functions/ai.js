const API = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-sonnet-4-6';

function clean(t, max) {
  if (!t) return '';
  return t.replace(/[\x00-\x1F\x7F-\x9F]/g,' ').replace(/\s+/g,' ').trim().substring(0, max||2000);
}

// Escapes raw control characters (newlines, tabs, carriage returns) that the
// model sometimes emits *inside* JSON string values. A literal newline inside
// a JSON string is invalid per spec, even though many LLMs produce them when
// writing multi-sentence text fields. This walks the string char by char,
// tracking whether we're inside a quoted string, and only touches characters
// that are actually inside a string value.
function sanitizeJSONText(str) {
  let out = '';
  let inString = false;
  let escapeNext = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escapeNext) { out += ch; escapeNext = false; continue; }
      if (ch === '\\') { out += ch; escapeNext = true; continue; }
      if (ch === '"') { inString = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      out += ch;
    } else {
      if (ch === '"') { inString = true; }
      out += ch;
    }
  }
  return out;
}

// Removes trailing commas before a closing } or ] which some models add
// (valid in JS, invalid in strict JSON).
function stripTrailingCommas(str) {
  return str.replace(/,(\s*[}\]])/g, '$1');
}

function safeParseJSON(raw) {
  // Attempt 1: parse as-is
  try { return JSON.parse(raw); } catch (e1) {
    // Attempt 2: sanitize control chars inside strings, then parse
    try { return JSON.parse(sanitizeJSONText(raw)); } catch (e2) {
      // Attempt 3: also strip trailing commas
      try { return JSON.parse(stripTrailingCommas(sanitizeJSONText(raw))); } catch (e3) {
        const preview = raw.length > 400 ? raw.slice(0, 200) + ' ... ' + raw.slice(-200) : raw;
        const err = new Error('Respuesta del modelo no es JSON valido: ' + e3.message + ' | preview: ' + preview);
        err.rawText = raw;
        throw err;
      }
    }
  }
}

async function ask(key, prompt, tokens) {
  const r = await fetch(API, {
    method: 'POST',
    headers: {'Content-Type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
    body: JSON.stringify({
      model: MODEL,
      max_tokens: tokens||800,
      system: 'Respond ONLY with a valid JSON object. No text before or after. No markdown. Start with { end with }. Inside string values, use \\n for line breaks instead of literal newlines. Never leave a string value or the JSON object unterminated.',
      messages: [{role:'user', content: prompt}]
    })
  });
  if (!r.ok) {
    const errBody = await r.text().catch(()=> '');
    throw new Error('API '+r.status+(errBody ? (' - '+errBody.slice(0,300)) : ''));
  }
  const d = await r.json();

  // If the model hit the token limit, the JSON is guaranteed to be truncated —
  // surface that clearly instead of letting JSON.parse fail with a cryptic position.
  if (d.stop_reason === 'max_tokens') {
    throw new Error('La respuesta del modelo se corto por limite de tokens (max_tokens='+ (tokens||800) +'). Aumenta max_tokens para esta accion.');
  }

  let t = (d.content?.[0]?.text||'').trim();
  // Strip any markdown fences
  t = t.replace(/^```json\s*/i,'').replace(/^```\s*/i,'').replace(/\s*```$/,'').trim();
  // Find JSON boundaries
  const s = t.indexOf('{'), e = t.lastIndexOf('}');
  if (s>=0 && e>s) t = t.slice(s, e+1);
  return safeParseJSON(t);
}

function getMetricas(puesto) {
  const p = (puesto||'').toLowerCase();
  if (p.match(/comerci|ventas|sales|cso|revenue/)) return 'facturacion conseguida, porcentaje de crecimiento, valor de contratos, cuota de mercado, margen';
  if (p.match(/rrhh|recursos humanos|hr|chro|talento|people/)) return 'personas gestionadas, reduccion de rotacion, mejora de eNPS, ahorro en coste laboral, tiempo de cobertura';
  if (p.match(/financ|cfo|tesor/)) return 'mejora de EBITDA, reduccion de deuda, cash flow, ahorro en costes financieros, retorno de inversion';
  if (p.match(/marketing|cmo|demand|brand/)) return 'incremento de leads, ROI de campana, coste de adquisicion, cuota de mercado, revenue generado';
  if (p.match(/operacion|coo|supply|logist/)) return 'reduccion de costes en porcentaje, mejora de productividad, ahorro economico, incidencias reducidas';
  if (p.match(/tecnolog|cto|digital|it |sistemas/)) return 'presupuesto gestionado, reduccion de incidencias, tiempo de implantacion, ahorro, usuarios impactados';
  if (p.match(/ceo|director general|managing/)) return 'crecimiento de ingresos, mejora de EBITDA, market share, valoracion, empleados gestionados';
  if (p.match(/country|regional|zona|area/)) return 'cuota de mercado, crecimiento de facturacion, clientes, rentabilidad, equipo gestionado';
  return 'porcentajes de mejora, euros gestionados, personas impactadas, tiempo ahorrado, clientes ganados';
}

exports.handler = async (event) => {
  const H = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json'};
  if (event.httpMethod==='OPTIONS') return {statusCode:200,headers:H,body:''};
  if (event.httpMethod!=='POST') return {statusCode:405,headers:H,body:JSON.stringify({error:'Metodo no permitido'})};

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return {statusCode:500,headers:H,body:JSON.stringify({error:'Sin API key'})};

  const emails = (process.env.ALLOWED_EMAILS||'').split(',').map(e=>e.trim().toLowerCase()).filter(Boolean);

  let body;
  try { body = JSON.parse(event.body||'{}'); }
  catch { return {statusCode:400,headers:H,body:JSON.stringify({error:'Body invalido'})}; }

  const {action, email:em} = body;
  const email = (em||'').trim().toLowerCase();

  if (action==='check_access') {
    return {statusCode:200,headers:H,body:JSON.stringify({allowed:emails.length===0||emails.includes(email)})};
  }
  if (emails.length>0 && !emails.includes(email)) return {statusCode:403,headers:H,body:JSON.stringify({error:'No autorizado'})};

  try {

    if (action==='analyze_documents') {
      const cv = clean(body.cvText, 1200);
      const job = clean(body.jobText, 600);
      const r = await ask(key,
        `Analyze this CV and job offer. Be concise: max 3 items per array, resumen under 20 words, each array item under 12 words. Return JSON with these exact keys:
{"candidato":{"nombre":"string","resumen":"string (max 20 words)","habilidades":["string","string","string"],"sectores":["string","string"]},"oferta":{"puesto":"string","empresa":"string","nivel":"string","sector":"string","competencias_clave":["string","string","string"]},"analisis_cruce":{"puntos_fuertes":["string","string","string"],"gaps":["string","string"],"angulos_nivel1":["string","string"],"angulos_nivel2":["string","string"],"angulos_nivel3":["string","string"]}}
CV: ${cv}
JOB: ${job}`, 1300);
      r.metricas_requeridas = getMetricas(r.oferta?.puesto);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,analysis:r})};
    }

    if (action==='build_arsenal') {
      const {analysis} = body;
      const stories = clean(body.userStories, 1500);
      const puesto = analysis?.oferta?.puesto||'directivo';
      const metricas = getMetricas(puesto);
      const r = await ask(key,
        `You are Susan, STAR interview coach. Analyze these professional stories for the role of ${puesto}.
MANDATORY STAR RULES: Every story R (Result) MUST have concrete metrics: ${metricas}. Without metrics = WEAK story.
Be concise: max 4 historias, each string field under 20 words, tipos_preguntas max 2 items.
Return JSON:
{"historias":[{"titulo":"string","situacion":"string (max 20 words)","tarea":"string (max 20 words)","accion":"string (max 20 words)","resultado":"string (max 20 words)","tiene_datos":false,"puntuacion_r":3,"fortaleza":"alta|media|baja","motivo_fortaleza":"string (max 15 words)","tipos_preguntas":["string","string"],"consejo":"string (max 15 words) - indicate EXACTLY what number to find","version_mejorada":"string (max 25 words)"}],"recomendacion_general":"string (max 25 words)"}
Stories: ${stories}`, 1500);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,arsenal:r})};
    }

    if (action==='generate_questions') {
      const {analysis, level} = body;
      const puesto = analysis?.oferta?.puesto||'el puesto';
      const sector = analysis?.oferta?.sector||'';
      const competencias = (analysis?.oferta?.competencias_clave||[]).join(', ');
      const metricas = getMetricas(puesto);
      const niveles = {1:'Recruiter - motivacion encaje trayectoria', 2:'HR Manager - competencias logros situaciones reales', 3:'General Director - impacto estrategico vision legado'};
      const cant = {1:6,2:7,3:6};
      const r = await ask(key,
        `Generate ${cant[level]||6} STAR interview questions for ${puesto} in ${sector}. Level: ${niveles[level]||niveles[1]}.
Competencies: ${competencias}. Expected metrics in answers: ${metricas}.
CRITICAL: Questions must be SPECIFIC to this exact role and sector, not generic. Be concise: each field under 20 words.
Return JSON:
{"preguntas":[{"id":1,"pregunta":"string in Spanish specific to this role (max 25 words)","competencia":"string","pista_star":"string - what metrics to include in R (max 15 words)","trampa_comun":"string - typical Mediterranean answer mistake (max 15 words)"}]}`, 1300);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,questions:r})};
    }

    if (action==='evaluate_answer') {
      const {question, answer, analysis, level} = body;
      const puesto = analysis?.oferta?.puesto||'';
      const competencias = (analysis?.oferta?.competencias_clave||[]).join(', ');
      const metricas = getMetricas(puesto);
      const lvls = {1:'Recruiter',2:'HR Manager',3:'General Director'};
      const hasM = /\d+[%€$]|\d+\s*(mill|k\b|euro|client|person|mes|año)|factur|ebitda|margen|creci|cuota|venta|ingreso|ahorro|roi|\d+\s*%/i.test(answer);
      const r = await ask(key,
        `Susan evaluates this STAR interview answer for ${puesto}. Level: ${lvls[level]||'Recruiter'}.
Required competencies: ${competencias}. Required metrics for R: ${metricas}.
${hasM?'Candidate included metrics. Check if relevant to the role.':'WARNING: No metrics found. R is incomplete. Max score 4/10.'}
SCORING: No metrics=max 4. Generic metrics=max 6. Role-specific metrics=7-10.
Be concise: each string field under 20 words, respuesta_optima and comparativa_top under 35 words.
Question: ${clean(question,200)}
Answer: ${clean(answer,1000)}
Return JSON in Spanish:
{"diagnostico":{"S":{"presente":true,"puntuacion":7,"calidad":"string (max 12 words)"},"T":{"presente":true,"puntuacion":7,"calidad":"string (max 12 words)"},"A":{"presente":true,"puntuacion":6,"calidad":"string (max 12 words)"},"R":{"presente":false,"puntuacion":3,"tiene_datos":false,"calidad":"string (max 12 words)"}},"puntuacion_global":5,"lo_que_funciono":"string (max 20 words)","lo_que_sobra":"string (max 20 words)","red_flags":[],"respuesta_optima":"string in first person with specific metrics (max 35 words)","comparativa_top":"string how top 10% candidate would answer (max 35 words)","explicacion_puntuacion":"string (max 15 words)","siguiente_paso":"string - exact metric to find (max 15 words)"}`, 1200);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,feedback:r})};
    }

    if (action==='recruiter_followup') {
      const {question, answer, analysis, followup_count} = body;
      if ((followup_count||0) >= 1) return {statusCode:200,headers:H,body:JSON.stringify({success:true,followup:{hacer_followup:false},continue:true})};
      const metricas = getMetricas(analysis?.oferta?.puesto);
      const hasM = /\d+[%€$]|\d+\s*(mill|k\b|euro|client|person|mes|año)|factur|ebitda|margen|creci|cuota|\d+\s*%/i.test(answer);
      const r = await ask(key,
        `You are Susan, a recruiter. The candidate just answered. ${!hasM?'They gave NO metrics. Press for specific numbers.':'They gave metrics but you can dig deeper.'}
Expected metrics: ${metricas}. Answer: ${clean(answer,600)}.
Should you ask ONE follow-up question? Only if answer lacks key information.
Return JSON: {"hacer_followup":true,"followup":"one specific follow-up question in Spanish like a real recruiter"}`, 300);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,followup:r,continue:!r.hacer_followup})};
    }

    if (action==='guided_next') {
      const {question, starStep, previousAnswers, analysis} = body;
      const metricas = getMetricas(analysis?.oferta?.puesto);
      const pasos = {S:'when/where/which company/context',T:'your specific responsibility',A:'what YOU did exactly step by step',R:`measurable result with: ${metricas}`};
      const r = await ask(key,
        `STAR coach. Extract: ${pasos[starStep]}. Question: ${clean(question,150)}. Already answered: ${JSON.stringify(previousAnswers)}.${starStep==='R'?' Ask for specific numbers.':''}
Return JSON: {"subpregunta":"follow-up in Spanish","pista":"short hint in Spanish"}`, 200);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,guided:r})};
    }

    if (action==='evaluate_pitch') {
      const {pitch, analysis} = body;
      const r = await ask(key,
        `Susan evaluates elevator pitch for ${analysis?.oferta?.puesto||''}. Return JSON in Spanish:
{"puntuacion_claridad":7,"puntuacion_impacto":6,"puntuacion_estructura":8,"puntuacion_diferenciacion":5,"puntuacion_global":6,"lo_que_funciono":"string","lo_que_falta":"string","red_flags_detectados":[],"pitch_optimo":"string","siguiente_paso":"string"}
Pitch: ${clean(pitch,1000)}`, 700);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,pitch_feedback:r})};
    }

    if (action==='evaluate_objection') {
      const {objection, answer, analysis} = body;
      const r = await ask(key,
        `Susan evaluates answer to tough interview question for ${analysis?.oferta?.puesto||''}. Return JSON in Spanish:
{"puntuacion":6,"lo_que_funciono":"string","lo_que_falta":"string","red_flags_detectados":[],"respuesta_optima":"string","siguiente_paso":"string"}
Question: ${clean(objection,150)} Answer: ${clean(answer,600)}`, 600);
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,objection_feedback:r})};
    }

    if (action==='generate_report') {
      const {analysis, sessions} = body;
      const sc = {};
      [1,2,3].forEach(l=>{
        const s=(sessions?.[l]||[]).filter(x=>x.feedback?.puntuacion_global);
        sc[l]=s.length?(s.reduce((a,b)=>a+b.feedback.puntuacion_global,0)/s.length):0;
      });
      const global = ((sc[1]+sc[2]+sc[3])/3).toFixed(1);
      const puesto = analysis?.oferta?.puesto||'';
      const nombre = analysis?.candidato?.nombre||'';

      // Three focused calls in parallel: wall-clock time stays close to the slowest single call, while total detail roughly triples.
      const [diag, exec, recs] = await Promise.all([
        ask(key,
          `Senior executive recruiter analyzes complete STAR interview training results across all three rounds. Candidate: ${nombre}. Role: ${puesto}. Scores: Nivel 1 Recruiter=${sc[1].toFixed(1)} Nivel 2 RRHH=${sc[2].toFixed(1)} Nivel 3 Dirección=${sc[3].toFixed(1)} Global=${global}.
Write like a professional recruiter's written assessment: specific, evidence-based, no generic filler. Each array item under 18 words. patron_principal under 35 words.
Return JSON in Spanish:
{"fortalezas":["string","string","string","string","string"],"areas_mejora":["string","string","string","string","string"],"patron_principal":"string (max 35 words) - the main recurring pattern observed across all three rounds"}`, 800),
        ask(key,
          `Senior executive recruiter writes the closing professional assessment for a candidate who completed a 3-round STAR interview training (Recruiter, RRHH, Dirección General). Candidate: ${nombre}. Role: ${puesto}. Global score: ${global}/10.
Write like a real headhunter's closing memo: precise, professional register, specific to this seniority and role — no generic coaching language.
Return JSON in Spanish:
{"probabilidad_exito":"Alta|Media-Alta|Media|Baja","valoracion_general":"string, professional executive tone (80-100 words) synthesizing the full process"}`, 500),
        ask(key,
          `Senior executive recruiter and STAR coach builds a detailed, prioritized action plan for a candidate who completed a 3-round STAR interview training. Candidate: ${nombre}. Role: ${puesto}. Global score: ${global}/10. Scores: Recruiter=${sc[1].toFixed(1)} RRHH=${sc[2].toFixed(1)} Dirección=${sc[3].toFixed(1)}.
Write like a real coaching action plan: specific, practical, with a concrete exercise for each recommendation — not generic advice. Exactly 4 recomendaciones, each tagged with a category and priority. Exactly 5 plan_mejora roadmap steps in logical order (immediate to final prep).
Return JSON in Spanish:
{"recomendaciones":[{"titulo":"string (max 8 words)","categoria":"string (1-2 words, e.g. Liderazgo, Métricas, Comunicación, Estrategia)","prioridad":"Alta|Media","descripcion":"string (max 35 words) - specific and evidence-based","accion_concreta":"string (max 25 words) - a specific practice exercise to do before the real interview"},{"titulo":"string (max 8 words)","categoria":"string (1-2 words)","prioridad":"Alta|Media","descripcion":"string (max 35 words)","accion_concreta":"string (max 25 words)"},{"titulo":"string (max 8 words)","categoria":"string (1-2 words)","prioridad":"Alta|Media","descripcion":"string (max 35 words)","accion_concreta":"string (max 25 words)"},{"titulo":"string (max 8 words)","categoria":"string (1-2 words)","prioridad":"Alta|Media","descripcion":"string (max 35 words)","accion_concreta":"string (max 25 words)"}],"plan_mejora":[{"fase":"string (max 4 words)","descripcion":"string (max 18 words)"},{"fase":"string (max 4 words)","descripcion":"string (max 18 words)"},{"fase":"string (max 4 words)","descripcion":"string (max 18 words)"},{"fase":"string (max 4 words)","descripcion":"string (max 18 words)"},{"fase":"string (max 4 words)","descripcion":"string (max 18 words)"}]}`, 1300)
      ]);

      const r = {
        puntuacion_global: Number(global),
        puntuacion_media_nivel1: Number(sc[1].toFixed(1)),
        puntuacion_media_nivel2: Number(sc[2].toFixed(1)),
        puntuacion_media_nivel3: Number(sc[3].toFixed(1)),
        ...diag,
        ...exec,
        ...recs
      };
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,report:r})};
    }

    if (action==='generate_level_report') {
      const {analysis, level, session} = body;
      const ln = {1:'Recruiter',2:'RRHH / Área',3:'Director General'};
      const items = (session||[]).filter(s=>s.feedback);
      const avg = items.length ? (items.reduce((a,b)=>a+(b.feedback.puntuacion_global||0),0)/items.length) : 0;
      const resumen = items.map((s,i)=>`P${i+1} (${(s.feedback.puntuacion_global||0)}/10): ${clean(s.feedback.lo_que_funciono,50)} | Mejora: ${clean(s.feedback.lo_que_sobra,50)}`).join(' / ');
      const puesto = analysis?.oferta?.puesto||'';
      const sector = analysis?.oferta?.sector||'';

      // Two focused calls in parallel: same wall-clock time as one call, roughly double the detail.
      const [diag, exec] = await Promise.all([
        ask(key,
          `Susan, senior STAR interview coach and executive recruiter, analyzes candidate performance in Nivel ${level} (${ln[level]||''}) for the role of ${puesto} (${sector}).
Average score: ${avg.toFixed(1)}/10.
Per-question summary: ${clean(resumen,700)}
Write like a professional recruiter's written assessment: specific, evidence-based, no generic filler. Each array item under 18 words. patron_principal under 35 words.
Return JSON in Spanish:
{"fortalezas":["string","string","string","string"],"areas_mejora":["string","string","string","string"],"patron_principal":"string (max 35 words) - the recurring behavioral or narrative pattern observed across answers"}`, 750),
        ask(key,
          `Susan, senior STAR interview coach and former executive recruiter, writes a professional written assessment for a candidate who just completed Nivel ${level} (${ln[level]||''}) for the role of ${puesto} (${sector}). Average score: ${avg.toFixed(1)}/10.
Write like a real headhunter's evaluation memo: precise, professional register, specific to this seniority level and sector — no generic coaching language.
Return JSON in Spanish:
{"valoracion":"string, professional executive tone (60-80 words) assessing performance in this specific round","recomendacion_siguiente_nivel":"string, specific and actionable coaching advice to prepare for the next round (35-45 words)","benchmark_sector":"string comparing this performance to what real candidates show in ${ln[level]||''} interviews for this seniority and sector (30-40 words)"}`, 750)
      ]);

      const r = {...diag, ...exec, puntuacion_media: Number(avg.toFixed(1))};
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,level_report:r})};
    }

    if (action==='generate_roleplay_cv') {
      const cvText = clean(body.cvText, 3000);
      const puesto = clean(body.puesto, 100) || '';
      const cant = Math.min(Math.max(body.cantidad||6, 3), 8);
      const metricas = getMetricas(puesto);
      const half1 = Math.ceil(cant/2), half2 = cant - half1;

      const contexto = `You are a senior international executive headhunter with 20 years running C-level and director-level searches across Europe and the US, and a purist of the Anglo-Saxon STAR interview methodology. Your job here is NOT to invent generic questions — it is to mine this exact CV for the specific claims, projects, and achievements a real interviewer would drill into, and build an interview-prep tool the candidate can study before the interview.
${puesto ? `Target role they are applying to: ${puesto}. ` : 'No specific target role was given — infer the most likely role and seniority from the CV itself.'}
Likely relevant metrics for this profile: ${metricas}.

CV TEXT:
"""${cvText}"""`;

      const reglasPreguntas = (n, startId) =>
        `Generate exactly ${n} STAR interview questions (id ${startId} to ${startId+n-1}), each one anchored to a SPECIFIC, REAL element of this CV (a role, a project, a period, a claimed result) — never a generic competency question that could apply to anyone. Reference the concrete fact from the CV inside the question itself when natural. Do not repeat questions about the same exact fact twice.

For EACH question also produce two short SAMPLE answers (40-60 words each, first person, as if the candidate is speaking about THEIR OWN real experience from the CV — not a generic example):
1. "respuesta_mediterranea": how this exact candidate would likely answer in a typical Mediterranean/Latin style — collective language ("hicimos", "el equipo"), long context/backstory, vague on personal contribution, apologetic or overly modest, few or no numbers, no clear structure.
2. "respuesta_star": how this exact candidate SHOULD answer using their real CV facts in a STAR-trained Anglo-Saxon style — first-person ownership ("yo hice", "lidere"), tight Situation-Task-Action-Result structure, concrete metrics (using real or plausible numbers consistent with ${metricas}), confident and concise.

For each question also produce, in Spanish, so the CANDIDATE understands exactly what is being tested and why:
- "basado_en": the specific fact/project/period from the CV this question is anchored to (max 15 words)
- "por_que_te_lo_preguntaran": short explanation of why an interviewer would ask this given their profile (max 20 words)
- "diferencias_clave": exactly 3 short bullets (max 12 words each) naming the concrete structural/linguistic differences between both sample answers
- "coaching_tip": one concrete, actionable line (max 20 words) telling the candidate exactly what to change to move from the Mediterranean version to the STAR version
- "senal_alerta": one short phrase (max 12 words) describing the trap/red flag to avoid falling into`;

      // Two focused calls in parallel: same wall-clock time as one call, avoids Netlify timeout on long generations.
      const calls = [
        ask(key,
          `${contexto}

STEP 1 — Read the CV and identify exactly 4 to 5 concrete competencies it evidences (e.g. gestion de equipos, negociacion, transformacion digital, expansion internacional...). For each one, cite the specific fact, project, or number in the CV that demonstrates it.

STEP 2 — ${reglasPreguntas(half1, 1)}

Return ONLY this JSON (all text in Spanish except the JSON keys):
{"competencias_detectadas":[{"competencia":"string","evidencia_cv":"string (max 20 words) - specific fact from the CV","por_que_relevante":"string (max 15 words)"}],"preguntas":[{"id":1,"pregunta":"string","competencia":"string","basado_en":"string","por_que_te_lo_preguntaran":"string","respuesta_mediterranea":"string","respuesta_star":"string","diferencias_clave":["string","string","string"],"coaching_tip":"string","senal_alerta":"string"}]}`, 1700)
      ];
      if (half2 > 0) {
        calls.push(ask(key,
          `${contexto}

${reglasPreguntas(half2, half1+1)}

Return ONLY this JSON (all text in Spanish except the JSON keys):
{"preguntas":[{"id":${half1+1},"pregunta":"string","competencia":"string","basado_en":"string","por_que_te_lo_preguntaran":"string","respuesta_mediterranea":"string","respuesta_star":"string","diferencias_clave":["string","string","string"],"coaching_tip":"string","senal_alerta":"string"}]}`, 1500));
      }

      const results = await Promise.all(calls);
      const merged = {
        competencias_detectadas: results[0].competencias_detectadas || [],
        preguntas: [...(results[0].preguntas||[]), ...((results[1]&&results[1].preguntas)||[])]
      };
      return {statusCode:200,headers:H,body:JSON.stringify({success:true,roleplay:merged})};
    }

    return {statusCode:400,headers:H,body:JSON.stringify({error:'Accion desconocida'})};

  } catch(e) {
    return {statusCode:500,headers:H,body:JSON.stringify({error:e.message})};
  }
};
