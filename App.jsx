import { useState, useEffect, useRef } from "react";

/* ── localStorage ── */
const LS={
  get:(k,d)=>{try{const v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch{return d;}},
  set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));}catch{}},
};

/* ── helpers ── */
const dayOfYear=()=>{const n=new Date(),s=new Date(n.getFullYear(),0,0);return Math.floor((n-s)/86400000);};
const weekKey=()=>{const d=new Date(),day=d.getDay(),diff=d.getDate()-day+(day===0?-6:1);return new Date(new Date().setDate(diff)).toISOString().slice(0,10);};
const isSunday=()=>new Date().getDay()===0;
const todayStr=()=>new Date().toISOString().slice(0,10);
const efsetToLevel=(score)=>{const s=parseInt(score,10);if(isNaN(s))return null;if(s<=30)return"A1";if(s<=40)return"A2";if(s<=52)return"B1";if(s<=64)return"B2";if(s<=78)return"C1";return"C2";};

/* ── design ── */
const LEVEL_COLOR={A1:"#34d399",A2:"#22d3ee",B1:"#818cf8",B2:"#a78bfa",C1:"#f472b6",C2:"#fbbf24"};
const accent="#818cf8",gold="#fbbf24";
const card={background:"rgba(255,255,255,0.045)",border:"1px solid rgba(255,255,255,0.09)",borderRadius:18,padding:20,backdropFilter:"blur(14px)"};
const PRIORITY_COLOR={high:"#ef4444",medium:"#f59e0b",low:"#22c55e"};
const PRIORITY_BG={high:"#ef444418",medium:"#f59e0b18",low:"#22c55e18"};
const FOCUS_OPTIONS=[{label:"5 min",s:300},{label:"10 min",s:600},{label:"15 min",s:900},{label:"30 min",s:1800},{label:"1 h",s:3600}];

/* ══════════════════════════════
   ALARM — rich multi-tone bell
   plays every time the timer hits 0
══════════════════════════════ */
function playAlarm(){
  try{
    const ctx=new(window.AudioContext||window.webkitAudioContext)();
    // 4 bell tones with decay
    const bells=[
      {freq:880, t:0,   dur:0.6},
      {freq:1100,t:0.65,dur:0.5},
      {freq:880, t:1.2, dur:0.6},
      {freq:1320,t:1.85,dur:0.8},
    ];
    bells.forEach(({freq,t,dur})=>{
      const osc=ctx.createOscillator();
      const gain=ctx.createGain();
      osc.connect(gain);gain.connect(ctx.destination);
      osc.type="sine";
      osc.frequency.setValueAtTime(freq,ctx.currentTime+t);
      gain.gain.setValueAtTime(0,ctx.currentTime+t);
      gain.gain.linearRampToValueAtTime(0.55,ctx.currentTime+t+0.02);
      gain.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+t+dur);
      osc.start(ctx.currentTime+t);
      osc.stop(ctx.currentTime+t+dur+0.05);
    });
  }catch(e){console.warn("Alarm error",e);}
}

/* ══════════════════════════════
   TTS — ElevenLabs if key set,
   fallback to Web Speech API
══════════════════════════════ */
/* ── pick the most natural available voice ── */
function getBestVoice(){
  const vs=window.speechSynthesis.getVoices();
  // Priority list: Microsoft & Apple neural voices are the most natural
  const preferred=[
    "Microsoft Aria Online","Microsoft Jenny Online","Microsoft Sonia Online",
    "Microsoft Libby Online","Microsoft Mia Online","Microsoft Zira",
    "Samantha","Karen","Moira","Fiona","Victoria",
    "Google US English","Google UK English Female",
  ];
  for(const name of preferred){
    const v=vs.find(x=>x.name.includes(name));
    if(v)return v;
  }
  // Fallback: any en-US then any en-
  return vs.find(x=>x.lang==="en-US")||vs.find(x=>x.lang.startsWith("en-"))||null;
}

function speakText(text,_unused,rate=0.82){
  if(!window.speechSynthesis){alert("Use Chrome or Edge for text-to-speech.");return;}
  window.speechSynthesis.cancel();
  const u=new SpeechSynthesisUtterance(text);
  u.lang="en-US";u.rate=rate;u.pitch=1;
  // voices load async — wait briefly if empty
  const trySpeak=()=>{
    const v=getBestVoice();
    if(v)u.voice=v;
    window.speechSynthesis.speak(u);
  };
  if(window.speechSynthesis.getVoices().length===0){
    window.speechSynthesis.onvoiceschanged=()=>{window.speechSynthesis.onvoiceschanged=null;trySpeak();};
  }else{trySpeak();}
}

/* ── AI call ── */
async function callAI(prompt){
  const res=await fetch("https://api.anthropic.com/v1/messages",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({model:"claude-sonnet-4-20250514",max_tokens:1000,messages:[{role:"user",content:prompt}]}),
  });
  const d=await res.json();
  return d.content?.map(b=>b.text||"").join("")||"No response.";
}

/* ── audio recorder ── */
function AudioRecorder({onResult,lang,label}){
  const [state,setState]=useState("idle");
  const [duration,setDuration]=useState(0);
  const [error,setError]=useState("");
  const [audioUrl,setAudioUrl]=useState(null);
  const [selfNote,setSelfNote]=useState("");
  const [submitted,setSubmitted]=useState(false);
  const mediaRef=useRef(null);
  const chunksRef=useRef([]);
  const timerRef=useRef(null);

  const start=async()=>{
    setError("");setAudioUrl(null);setSelfNote("");setSubmitted(false);
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      const mr=new MediaRecorder(stream,{mimeType:MediaRecorder.isTypeSupported("audio/webm")?"audio/webm":"audio/ogg"});
      chunksRef.current=[];
      mr.ondataavailable=e=>{if(e.data.size>0)chunksRef.current.push(e.data);};
      mr.onstop=()=>{
        stream.getTracks().forEach(t=>t.stop());
        const blob=new Blob(chunksRef.current,{type:mr.mimeType});
        setAudioUrl(URL.createObjectURL(blob));setState("done");
      };
      mr.start(100);mediaRef.current=mr;
      setState("recording");setDuration(0);
      timerRef.current=setInterval(()=>setDuration(d=>d+1),1000);
    }catch(e){setError(lang==="en"?"Microphone access denied. Allow microphone in browser settings.":"Accès micro refusé. Autorisez le microphone dans les paramètres.");}
  };

  const stop=()=>{clearInterval(timerRef.current);if(mediaRef.current&&mediaRef.current.state==="recording")mediaRef.current.stop();};
  const submit=()=>{setSubmitted(true);onResult(selfNote,duration);};
  const fmt=s=>`${String(Math.floor(s/60)).padStart(2,"0")}:${String(s%60).padStart(2,"0")}`;

  return(
    <div style={{display:"flex",flexDirection:"column",gap:10}}>
      <style>{`@keyframes blink{0%,100%{opacity:1}50%{opacity:0}}`}</style>
      {error&&<div style={{padding:"9px 12px",background:"rgba(239,68,68,0.1)",border:"1px solid rgba(239,68,68,0.3)",borderRadius:9,fontSize:"0.79rem",color:"#ef4444"}}>{error}</div>}
      {state==="idle"&&<button onClick={start} style={{display:"flex",alignItems:"center",gap:8,background:"#ef4444",color:"#fff",border:"none",borderRadius:11,padding:"10px 20px",fontSize:"0.83rem",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif",width:"fit-content"}}>
        <span style={{width:10,height:10,borderRadius:"50%",background:"#fff",display:"inline-block"}}/>{label||(lang==="en"?"Start Recording":"Commencer")}
      </button>}
      {state==="recording"&&<div style={{display:"flex",flexDirection:"column",gap:8}}>
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <div style={{width:11,height:11,borderRadius:"50%",background:"#ef4444",animation:"blink 1s infinite"}}/>
          <span style={{color:"#ef4444",fontWeight:700,fontFamily:"'Sora',sans-serif",fontSize:"0.9rem"}}>{fmt(duration)}</span>
          <span style={{color:"#64748b",fontSize:"0.77rem"}}>{lang==="en"?"Recording…":"Enregistrement…"}</span>
        </div>
        <button onClick={stop} style={{display:"flex",alignItems:"center",gap:8,background:"#1e293b",color:"#ef4444",border:"2px solid #ef4444",borderRadius:11,padding:"9px 18px",fontSize:"0.83rem",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif",width:"fit-content"}}>
          ⏹ {lang==="en"?"Stop":"Arrêter"}
        </button>
      </div>}
      {state==="done"&&audioUrl&&!submitted&&<div style={{display:"flex",flexDirection:"column",gap:9}}>
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <span style={{fontSize:"0.77rem",color:"#34d399",fontWeight:600}}>✓ {lang==="en"?`Recorded (${fmt(duration)})`:`Enregistré (${fmt(duration)})`}</span>
          <button onClick={start} style={{background:"none",border:"none",color:"#64748b",cursor:"pointer",fontSize:"0.72rem",fontFamily:"'Sora',sans-serif",textDecoration:"underline"}}>{lang==="en"?"Re-record":"Recommencer"}</button>
        </div>
        <audio controls src={audioUrl} style={{width:"100%",borderRadius:8,height:34}}/>
        <div style={{fontSize:"0.73rem",color:"#64748b"}}>{lang==="en"?"Optional — note words you found difficult:":"Facultatif — note les mots difficiles :"}</div>
        <input value={selfNote} onChange={e=>setSelfNote(e.target.value)} placeholder={lang==="en"?"e.g. I struggled with…":"ex. J'ai eu du mal avec…"}
          style={{background:"rgba(255,255,255,0.06)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:9,padding:"7px 11px",color:"#f1f5f9",fontSize:"0.79rem",fontFamily:"'Sora',sans-serif",outline:"none"}}/>
        <button onClick={submit} style={{background:gold,color:"#070512",border:"none",borderRadius:10,padding:"10px 18px",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.82rem",width:"fit-content"}}>
          🤖 {lang==="en"?"Get AI Feedback":"Obtenir le feedback IA"}
        </button>
      </div>}
      {submitted&&<div style={{fontSize:"0.77rem",color:"#34d399"}}>✓ {lang==="en"?"Submitted for feedback":"Envoyé pour feedback"}</div>}
    </div>
  );
}

/* ── subcomponents ── */
function LvlBadge({level}){return <span style={{fontSize:"0.68rem",padding:"2px 10px",borderRadius:8,background:`${LEVEL_COLOR[level]}22`,color:LEVEL_COLOR[level],fontWeight:700,fontFamily:"'Sora',sans-serif"}}>{level}</span>;}
function Ring({value,max,color=accent,size=72}){
  const r=28,c=2*Math.PI*r,pct=max?Math.min(value/max,1):0;
  return(<svg width={size} height={size} viewBox="0 0 72 72">
    <circle cx="36" cy="36" r={r} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="7"/>
    <circle cx="36" cy="36" r={r} fill="none" stroke={color} strokeWidth="7" strokeDasharray={c} strokeDashoffset={c*(1-pct)} strokeLinecap="round" transform="rotate(-90 36 36)" style={{transition:"stroke-dashoffset 0.7s ease"}}/>
    <text x="36" y="41" textAnchor="middle" fontSize="13" fill={color} fontWeight="700" fontFamily="'Sora',sans-serif">{Math.round(pct*100)}%</text>
  </svg>);
}

/* ══════════════════════════════
   EF SET SCREEN
══════════════════════════════ */
function EFSetScreen({name,onComplete}){
  const [step,setStep]=useState("intro");
  const [score,setScore]=useState("");
  const [err,setErr]=useState("");

  const handleScore=()=>{
    const s=parseInt(score,10);
    if(isNaN(s)||s<1||s>100){setErr("Please enter a valid score between 1 and 100.");return;}
    onComplete(efsetToLevel(s),s);
  };

  const BG="linear-gradient(145deg,#070512 0%,#0d0a28 55%,#070512 100%)";
  return(
    <div style={{minHeight:"100vh",background:BG,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"28px 18px",fontFamily:"'Sora',sans-serif",color:"#f1f5f9",textAlign:"center",boxSizing:"border-box"}}>
      <link href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;600;700&family=Fraunces:ital,opsz,wght@0,9..144,700;1,9..144,400&display=swap" rel="stylesheet"/>
      <div style={{display:"inline-flex",alignItems:"center",gap:10,marginBottom:28}}>
        <div style={{width:38,height:38,borderRadius:10,background:`linear-gradient(135deg,${accent},#6366f1)`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:"0.8rem",fontWeight:800,color:"#fff"}}>AF</div>
        <span style={{fontSize:"1.2rem",fontFamily:"'Fraunces',serif",fontWeight:700,letterSpacing:"0.06em"}}>AF ENGLISH</span>
      </div>

      {step==="intro"&&<div style={{maxWidth:480,width:"100%"}}>
        <div style={{fontSize:"1.4rem",fontFamily:"'Fraunces',serif",fontWeight:700,marginBottom:10}}>Welcome, {name}! 👋</div>
        <div style={{fontSize:"0.87rem",color:"#94a3b8",lineHeight:1.75,marginBottom:24}}>
          To personalise your dashboard, we use the <strong style={{color:"#f1f5f9"}}>EF SET</strong> — the world's only free, standardised English test (CEFR A1→C2).<br/><br/>
          It takes about <strong style={{color:gold}}>90 minutes</strong> and tests Reading, Listening, Writing and Speaking. At the end you get a score (1–100).
        </div>
        <div style={{...card,marginBottom:22,textAlign:"left"}}>
          {[{icon:"📖",t:"Reading & Listening comprehension"},{icon:"✍️",t:"Writing & Speaking exercises"},{icon:"⏱",t:"~90 minutes in one sitting"},{icon:"🆓",t:"Completely free — no account needed"},{icon:"🎯",t:"Score 1–100 + CEFR level (A1–C2)"}].map((i,k)=>(
            <div key={k} style={{display:"flex",alignItems:"flex-start",gap:10,marginBottom:8}}>
              <span style={{fontSize:"1rem",flexShrink:0}}>{i.icon}</span>
              <span style={{fontSize:"0.83rem",color:"#cbd5e1",lineHeight:1.6}}>{i.t}</span>
            </div>
          ))}
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          {/* 4-skill full test */}
          <a href="https://www.efset.org/4-skill/" target="_blank" rel="noopener noreferrer"
            style={{display:"flex",alignItems:"center",gap:12,background:accent,color:"#070512",borderRadius:13,padding:"13px 20px",fontSize:"0.9rem",fontWeight:700,textDecoration:"none",marginBottom:0}}>
            <span style={{fontSize:"1.3rem"}}>🎯</span>
            <div style={{textAlign:"left"}}>
              <div style={{fontWeight:700}}>Take the Full EF SET — 4 Skills</div>
              <div style={{fontSize:"0.72rem",opacity:0.75,fontWeight:400}}>Reading · Listening · Writing · Speaking — ~90 min</div>
            </div>
          </a>
          <button onClick={()=>setStep("enter")} style={{background:"rgba(255,255,255,0.07)",border:"1px solid rgba(255,255,255,0.12)",color:"#94a3b8",borderRadius:13,padding:"12px 24px",fontSize:"0.87rem",cursor:"pointer",fontFamily:"'Sora',sans-serif"}}>
            I already have my score →
          </button>
        </div>
        <div style={{fontSize:"0.67rem",color:"#334155",marginTop:10}}>efset.org is an external service by Education First. AF English is not affiliated.</div>
      </div>}

      {step==="enter"&&<div style={{maxWidth:400,width:"100%"}}>
        <div style={{fontSize:"1.4rem",fontFamily:"'Fraunces',serif",fontWeight:700,marginBottom:8}}>Enter Your EF SET Score</div>
        <div style={{fontSize:"0.85rem",color:"#94a3b8",marginBottom:20}}>Your score is shown on your EF SET results page (a number from 1 to 100).</div>
        <div style={{...card,marginBottom:18,textAlign:"left"}}>
          <div style={{fontSize:"0.63rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b",marginBottom:8}}>Score → CEFR Level</div>
          {[["1–30","A1","Beginner"],["31–40","A2","Elementary"],["41–52","B1","Intermediate"],["53–64","B2","Upper-Intermediate"],["65–78","C1","Advanced"],["79–100","C2","Mastery"]].map(([range,lvl,name])=>(
            <div key={lvl} style={{display:"flex",alignItems:"center",gap:10,marginBottom:5}}>
              <span style={{fontSize:"0.7rem",padding:"2px 8px",borderRadius:6,background:`${LEVEL_COLOR[lvl]}22`,color:LEVEL_COLOR[lvl],fontWeight:700,minWidth:26,textAlign:"center"}}>{lvl}</span>
              <span style={{fontSize:"0.76rem",color:"#64748b",minWidth:46}}>{range}</span>
              <span style={{fontSize:"0.76rem",color:"#cbd5e1"}}>{name}</span>
            </div>
          ))}
        </div>
        <input type="number" min="1" max="100" value={score} onChange={e=>{setScore(e.target.value);setErr("");}} onKeyDown={e=>e.key==="Enter"&&handleScore()} placeholder="e.g. 58"
          style={{width:"100%",background:"rgba(255,255,255,0.08)",border:`1px solid ${err?"#ef4444":"rgba(255,255,255,0.15)"}`,borderRadius:13,padding:"15px 18px",color:"#f1f5f9",fontSize:"1.4rem",fontFamily:"'Fraunces',serif",outline:"none",textAlign:"center",boxSizing:"border-box",marginBottom:8}}/>
        {err&&<div style={{fontSize:"0.77rem",color:"#ef4444",marginBottom:8}}>{err}</div>}
        {score&&!err&&(()=>{const l=efsetToLevel(score);return l&&<div style={{fontSize:"0.83rem",color:LEVEL_COLOR[l],marginBottom:12,fontWeight:600}}>→ Level <span style={{fontFamily:"'Fraunces',serif",fontSize:"1.1rem"}}>{l}</span></div>;})()}
        <button onClick={handleScore} disabled={!score} style={{width:"100%",background:score?accent:"#334155",color:"#070512",border:"none",borderRadius:12,padding:"13px",fontSize:"0.9rem",fontWeight:700,cursor:score?"pointer":"not-allowed",fontFamily:"'Sora',sans-serif",opacity:score?1:.5,marginBottom:8}}>
          Set My Level & Start →
        </button>
        <button onClick={()=>setStep("intro")} style={{background:"none",border:"none",color:"#64748b",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.77rem",textDecoration:"underline"}}>← Back</button>
      </div>}
    </div>
  );
}

/* ══════════════════════════════
   DAILY EXERCISES DATA
══════════════════════════════ */
const DE={
  reading:[
    {level:"A1",title:"My Morning Routine",text:"Every morning I wake up at 7 o'clock. I brush my teeth and take a shower. Then I eat breakfast — usually bread and eggs. After that, I go to school by bus. I like mornings because they are quiet and peaceful.",task:"Read this text aloud and record yourself. Then answer: What time does the person wake up? What do they eat for breakfast?"},
    {level:"A2",title:"A Letter from a Friend",text:"Hi Sarah! How are you? I am writing from Paris. I arrived two days ago and I love it here. Yesterday I visited the Eiffel Tower — it was amazing! The food is delicious. I tried croissants and cheese. I will be back next Sunday. See you soon!",task:"Read aloud and record. Then answer: Where is the writer? What did they visit? When are they coming back?"},
    {level:"B1",title:"The Benefits of Reading",text:"Reading regularly has numerous benefits for both the mind and the body. Studies show that people who read at least 30 minutes a day have lower stress levels. Reading fiction, in particular, improves empathy by allowing readers to experience different perspectives. Furthermore, it strengthens vocabulary and improves concentration — skills that are valuable in both personal and professional life.",task:"Read aloud clearly and record. Then summarise the text in 2–3 sentences in your own words."},
    {level:"B2",title:"Artificial Intelligence in the Workplace",text:"The integration of artificial intelligence into professional environments is reshaping the nature of work at an unprecedented pace. While proponents argue that AI enhances productivity by automating repetitive tasks, critics warn of significant job displacement, particularly among low-skilled workers. What remains clear is that adaptability — the capacity to learn new skills and embrace change — will be the defining characteristic of tomorrow's workforce.",task:"Read aloud with expression and record. Then: What is the writer's position on AI? What skill does the writer consider most important?"},
    {level:"C1",title:"The Paradox of Choice",text:"Psychologist Barry Schwartz argued in his seminal work that an abundance of choice, rather than liberating individuals, can paradoxically lead to paralysis and dissatisfaction. When faced with too many options, people tend to second-guess their decisions and ruminate on alternatives not taken. This phenomenon — sometimes called the tyranny of choice — challenges the long-held assumption that more freedom invariably leads to greater happiness.",task:"Read aloud at a natural pace and record. Then explain the paradox of choice in your own words and give your opinion."},
    {level:"C2",title:"On the Nature of Language",text:"Language is not merely a tool for communication; it is the very medium through which we perceive and construct reality. The Sapir-Whorf hypothesis, in its strong form, posits that the structure of a language determines — rather than merely influences — the thoughts of its speakers. Though largely discredited in its extreme version, the hypothesis continues to provoke debate about the extent to which linguistic categories shape cognitive experience.",task:"Read aloud with full expression and record. Then critically evaluate the hypothesis as presented."},
  ],
  writing:[
    {level:"A1",title:"Introduce Yourself",prompt:"Write 5 sentences: your name, age, country, one hobby, and one favourite food.",tip:"Use: My name is… / I am… / I like… / My favourite…"},
    {level:"A2",title:"My Last Weekend",prompt:"Write 6–8 sentences about what you did last weekend. Use past tense verbs.",tip:"Use: I went… / I saw… / I ate… / It was… / I felt…"},
    {level:"B1",title:"Advantages and Disadvantages",prompt:"Write 100–120 words about the advantages and disadvantages of learning English online.",tip:"Use: On one hand… / On the other hand… / However… / In conclusion…"},
    {level:"B2",title:"Formal Email",prompt:"Write a formal email (120–150 words) to a potential employer expressing interest in an English teaching assistant position.",tip:"Use: I am writing to express… / I would be grateful… / Please do not hesitate to…"},
    {level:"C1",title:"Opinion Essay",prompt:"'Technology has made human communication richer, not poorer.' Write a 200–250 word essay arguing for or against.",tip:"Structure: Introduction → Argument 1 → Argument 2 → Counter-argument → Conclusion."},
    {level:"C2",title:"Critical Commentary",prompt:"Write a 250–300 word commentary on: 'A language is not just a means of communication; it is a repository of cultural memory.'",tip:"Paraphrase → analyse merits → counterargument → nuanced conclusion."},
  ],
  listening:[
    {
      level:"A1",
      title:"At the Market",
      transcript:`Seller: Good morning! Welcome to the market. Can I help you?
Customer: Yes, please. I want some apples and bananas.
Seller: Of course! How many apples do you want?
Customer: Six apples, please. And two bananas.
Seller: Here you are. That is two dollars, please.
Customer: Thank you very much. Have a good day!
Seller: You too! Goodbye!`,
      questions:[
        "Where does this conversation take place?",
        "What does the customer buy?",
        "How much does the customer pay?"
      ]
    },
    {
      level:"A2",
      title:"Making Plans with a Friend",
      transcript:`Anna: Hi Tom! Are you free this weekend?
Tom: Hi Anna! Yes, I think so. What do you have in mind?
Anna: I was thinking we could go to the new café on Green Street. Have you heard about it?
Tom: No, I haven't. What kind of food do they serve?
Anna: They serve sandwiches, salads and really good coffee. My colleague went last week and loved it.
Tom: That sounds great! What time were you thinking?
Anna: Maybe Saturday afternoon, around 2 o'clock?
Tom: Perfect. I'll meet you there. Should I bring anyone else?
Anna: Sure, bring whoever you like! The more, the merrier.
Tom: Brilliant. See you Saturday then!`,
      questions:[
        "What are Anna and Tom planning to do?",
        "Where is the café located?",
        "What time are they meeting?"
      ]
    },
    {
      level:"B1",
      title:"A Radio Interview About Remote Work",
      transcript:`Host: Good evening and welcome to the show. Tonight we are talking about remote work with our guest, Sarah, who has been working from home for three years. Sarah, what do you think is the biggest advantage of working remotely?
Sarah: Thank you for having me. I think the main advantage is flexibility. I can organise my day around my most productive hours. For example, I do my most creative work in the morning when I feel fresh, and I handle emails in the afternoon.
Host: That makes sense. But what about the challenges? A lot of people struggle with isolation.
Sarah: That's absolutely true. At first, I found it quite lonely. You miss those spontaneous conversations by the coffee machine. But I've learned to schedule regular video calls with my team, and that really helps.
Host: What advice would you give to someone just starting to work from home?
Sarah: My number one piece of advice is to create a dedicated workspace. Even if it's just a corner of your bedroom, having a specific place for work helps your brain switch into professional mode.`,
      questions:[
        "What does Sarah say is the biggest advantage of remote work?",
        "What challenge does Sarah mention, and how does she manage it?",
        "What is her top piece of advice for new remote workers?"
      ]
    },
    {
      level:"B2",
      title:"A Discussion on Artificial Intelligence",
      transcript:`Presenter: The question of whether artificial intelligence will ultimately help or harm society remains one of the most hotly debated topics of our time. Joining me today are two experts with very different views. Dr Chen, let's start with you.
Dr Chen: Thank you. My position is that AI is fundamentally a tool — like electricity or the internet before it. The technology itself is neutral. What matters is how we choose to deploy it. In healthcare, AI is already saving lives by detecting cancers earlier than any human doctor could. In education, it's personalising learning for millions of students who would otherwise fall through the cracks.
Presenter: Professor Mills, you take a more cautious view.
Professor Mills: I do. And I want to be clear — I'm not a technophobe. My concern is the pace of change. We are deploying AI systems at a speed that outstrips our ability to understand their social consequences. Who is accountable when an AI algorithm makes a decision that harms someone? These are questions we haven't answered yet.
Presenter: A fair point. Dr Chen, how do you respond?
Dr Chen: Accountability is a genuine challenge, I agree. But the solution is better regulation, not slower adoption. History shows that society always adapts to disruptive technologies.`,
      questions:[
        "What is Dr Chen's main argument about AI?",
        "What is Professor Mills' main concern?",
        "What does Dr Chen suggest as a solution to the accountability problem?"
      ]
    },
    {
      level:"C1",
      title:"A Lecture on Language and Thought",
      transcript:`Lecturer: Today I want to explore a question that sits at the intersection of linguistics and cognitive science: does the language we speak shape the way we think? This debate has a long history, often associated with the Sapir-Whorf hypothesis, named after the linguist Edward Sapir and his student Benjamin Lee Whorf.
In its strong form — sometimes called linguistic determinism — the hypothesis claims that language determines thought entirely. That is, you literally cannot think thoughts that your language has no words for. This extreme version has been largely discredited. The evidence simply does not support the idea that speakers of different languages are cognitively imprisoned by their vocabulary.
However, the weak version — linguistic relativity — is far more interesting and has gained considerable empirical support. Research by Lera Boroditsky at Stanford demonstrated that speakers of different languages do differ subtly in how they perceive time, colour, and spatial relationships.
For instance, English speakers tend to conceptualise time horizontally — we say an event lies ahead of us, or that we put the past behind us. Mandarin speakers, by contrast, more frequently use vertical metaphors for time. And crucially, these differences appear in non-linguistic tasks as well — suggesting that language does influence cognition, even if it does not wholly determine it.
The implications for language teaching are profound. When your students acquire English, they are not merely learning a code for expressing pre-existing thoughts. They are acquiring a new lens through which to perceive and organise experience.`,
      questions:[
        "What is the difference between the strong and weak versions of the Sapir-Whorf hypothesis?",
        "What did Boroditsky's research demonstrate about time perception?",
        "What does the lecturer suggest are the implications for English language teaching?"
      ]
    },
    {
      level:"C2",
      title:"A Panel Debate on Global English",
      transcript:`Moderator: Our question tonight: is the global dominance of English a force for human connection or a form of cultural imperialism? Dr Osei, you argue it is the former.
Dr Osei: Indeed. English today functions less as a national language than as a global commons — a lingua franca that allows a scientist in Accra, a filmmaker in Jakarta and a philosopher in Warsaw to exchange ideas without the mediation of translators. This is historically unprecedented and profoundly democratising.
Moderator: Professor Vidal, you see a darker picture.
Professor Vidal: The metaphor of a commons is seductive but misleading. A commons implies equal access, equal ownership. But English is not equally owned. Native speakers — particularly from the UK and United States — retain enormous gatekeeping power over what counts as correct, prestigious, or professional English. Speakers from the Global South who speak English as a second or third language are perpetually marked as deficient relative to a standard they had no hand in creating.
Dr Osei: With respect, Professor Vidal is conflating the language itself with the institutions that police its use. We should dismantle those institutions, not abandon the language.
Professor Vidal: That distinction is philosophically neat but practically hollow. Language and power are inseparable. You cannot disentangle English from the history of colonialism that spread it.
Moderator: I think we can all agree that this question is far from settled.`,
      questions:[
        "What metaphor does Dr Osei use, and how does Professor Vidal challenge it?",
        "What does Professor Vidal mean by 'gatekeeping power'?",
        "Identify one rhetorical technique used by either speaker and explain its effect."
      ]
    },
  ],
  shadowing:[
    {level:"A1",phrases:[{text:"Hello! How are you today?",ipa:"/həˈloʊ haʊ ɑː juː təˈdeɪ/",fr:"Bonjour ! Comment vas-tu ?"},{text:"My name is… Nice to meet you!",ipa:"/maɪ neɪm ɪz … naɪs tə miːt juː/",fr:"Je m'appelle… Ravi de te rencontrer !"},{text:"I don't understand. Can you repeat?",ipa:"/aɪ doʊnt ʌndəˈstænd/",fr:"Je ne comprends pas."},{text:"What time is it, please?",ipa:"/wɒt taɪm ɪz ɪt pliːz/",fr:"Quelle heure est-il ?"}]},
    {level:"A2",phrases:[{text:"Could you repeat that more slowly?",ipa:"/kʊd juː rɪˈpiːt ðæt mɔː ˈsləʊli/",fr:"Pouvez-vous répéter plus lentement ?"},{text:"I'm looking forward to it.",ipa:"/aɪm ˈlʊkɪŋ ˈfɔːwəd tə ɪt/",fr:"J'ai hâte."},{text:"It was nice talking to you.",ipa:"/ɪt wɒz naɪs ˈtɔːkɪŋ tə juː/",fr:"C'était agréable."},{text:"Break the ice.",ipa:"/breɪk ðə aɪs/",fr:"Briser la glace."}]},
    {level:"B1",phrases:[{text:"I was wondering if you could help me.",ipa:"/aɪ wɒz ˈwʌndərɪŋ ɪf juː kʊd help miː/",fr:"Je me demandais si vous pourriez m'aider."},{text:"It's easier said than done.",ipa:"/ɪts ˈiːziər sed ðæn dʌn/",fr:"Plus facile à dire qu'à faire."},{text:"On the other hand…",ipa:"/ɒn ðə ˈʌðər hænd/",fr:"D'un autre côté…"},{text:"Let's look at this from a different angle.",ipa:"/lets lʊk æt ðɪs frɒm ə ˈdɪfrənt ˈæŋɡəl/",fr:"Voyons cela sous un angle différent."}]},
    {level:"B2",phrases:[{text:"I'd like to bring to your attention…",ipa:"/aɪd laɪk tə brɪŋ tə jɔːr əˈtenʃən/",fr:"Je voudrais attirer votre attention sur…"},{text:"The ball is in your court.",ipa:"/ðə bɔːl ɪz ɪn jɔː kɔːt/",fr:"C'est à vous de jouer."},{text:"It goes without saying that…",ipa:"/ɪt ɡəʊz wɪˈðaʊt ˈseɪɪŋ ðæt/",fr:"Il va sans dire que…"},{text:"We need to think outside the box.",ipa:"/wiː niːd tə θɪŋk ˌaʊtˈsaɪd ðə bɒks/",fr:"Sortir des sentiers battus."}]},
    {level:"C1",phrases:[{text:"The implications of this are far-reaching.",ipa:"/ðə ˌɪmplɪˈkeɪʃənz əv ðɪs ɑː fɑːˈriːtʃɪŋ/",fr:"Les implications sont considérables."},{text:"I'd argue that the evidence suggests otherwise.",ipa:"/aɪd ˈɑːɡjuː ðæt ðə ˈevɪdəns səˈdʒests ˈʌðəwaɪz/",fr:"Les preuves suggèrent le contraire."},{text:"Notwithstanding the challenges…",ipa:"/ˌnɒtwɪθˈstændɪŋ ðə ˈtʃælɪndʒɪz/",fr:"Nonobstant les défis…"},{text:"It's a double-edged sword.",ipa:"/ɪts ə ˌdʌbəl ˈedʒd sɔːd/",fr:"Une arme à double tranchant."}]},
    {level:"C2",phrases:[{text:"The crux of the matter is that…",ipa:"/ðə krʌks əv ðə ˈmætər ɪz ðæt/",fr:"Le nœud du problème est que…"},{text:"This warrants further scrutiny.",ipa:"/ðɪs ˈwɒrənts ˈfɜːðər ˈskruːtɪni/",fr:"Cela mérite un examen plus approfondi."},{text:"The nuance is often lost in translation.",ipa:"/ðə ˈnjuːɑːns ɪz ˈɒfən lɒst/",fr:"La nuance est souvent perdue."},{text:"One must tread carefully in this regard.",ipa:"/wʌn mʌst tred ˈkeəfəli/",fr:"Il faut agir avec précaution."}]},
  ],
  speaking:[
    {level:"A1",topic:"Talk about your family.",prompt:"Describe your family. How many people? Names? What do they do?",tips:["Use: My family has… / My mother is…","Speak for at least 1 minute.","Don't worry about mistakes — just keep talking!"]},
    {level:"A2",topic:"Your favourite place.",prompt:"Describe your favourite place. Where? Why do you like it? What do you do there?",tips:["Use past and present tenses.","Use at least 5 adjectives.","Aim for 2 minutes."]},
    {level:"B1",topic:"Technology in daily life.",prompt:"How has technology changed your daily life? Give examples. Benefits and drawbacks?",tips:["Structure: intro → examples → advantages → disadvantages → conclusion.","Use: On one hand… / However…","Aim for 3 minutes."]},
    {level:"B2",topic:"Education systems.",prompt:"Compare education in your country with English-speaking countries. Key differences? What would you improve?",tips:["Use: whereas, while, in contrast.","Support with specific examples.","Aim for 3–4 minutes."]},
    {level:"C1",topic:"Language and identity.",prompt:"To what extent does the language we speak shape our identity?",tips:["Develop a clear argument with a thesis.","Use hedging: arguably, it could be said…","Aim for 4–5 minutes."]},
    {level:"C2",topic:"Ethics of artificial intelligence.",prompt:"'The greatest risk of AI is not that machines will think like humans, but that humans will think like machines.' Discuss critically.",tips:["Structure: thesis → antithesis → synthesis.","Use rhetorical devices.","Aim for 5+ minutes."]},
  ],
  idiom:[
    {level:"A1",expr:"Nice to meet you!",fr:"Enchanté(e)!",meaning:"A polite greeting when you first meet someone.",ex1:"— Hi, I'm Amara. — Nice to meet you!",ex2:"Shake hands and say 'Nice to meet you!' when introduced."},
    {level:"A2",expr:"Break the ice",fr:"Briser la glace",meaning:"To say something to make people feel comfortable meeting for the first time.",ex1:"He told a joke to break the ice.",ex2:"Asking about someone's weekend is a great way to break the ice."},
    {level:"B1",expr:"It's easier said than done.",fr:"C'est plus facile à dire qu'à faire.",meaning:"Something sounds simple but is actually difficult.",ex1:"'Just speak English all the time!' — Easier said than done!",ex2:"Changing habits is easier said than done."},
    {level:"B2",expr:"The ball is in your court.",fr:"C'est à vous de jouer.",meaning:"It is your turn to take action or make a decision.",ex1:"I've given you all the tools — the ball is in your court now.",ex2:"After the interview, the ball was in their court."},
    {level:"C1",expr:"A double-edged sword",fr:"Une arme à double tranchant",meaning:"Something with both advantages and serious disadvantages.",ex1:"Social media is a double-edged sword: it connects people but spreads misinformation.",ex2:"Globalisation is often described as a double-edged sword."},
    {level:"C2",expr:"The crux of the matter",fr:"Le nœud du problème",meaning:"The most important or difficult part of an issue.",ex1:"The crux of the matter is funding.",ex2:"The crux of the matter is whether we can trust the data."},
  ],
};

/* ── Reading section ── */
function ReadingSection({level,lang,apiKey}){
  const ex=DE.reading.find(e=>e.level===level)||DE.reading[0];
  const [feedback,setFeedback]=useState("");
  const [loading,setLoading]=useState(false);

  const handleRec=async(selfNote,duration)=>{
    setLoading(true);setFeedback("");
    const prompt=`You are an expert English pronunciation and reading coach. A ${level} level learner read this text aloud for ${duration} seconds:\n\n"${ex.text}"\n\n${selfNote?`They noted: "${selfNote}"`:""}\n\nProvide in ${lang==="fr"?"French":"English"}:\n1. 🌟 Encouragement (1 sentence)\n2. 🔤 3–4 key pronunciation challenges in THIS text with phonetic tips\n3. 🎯 Fluency tips: rhythm, pausing, connected speech\n4. 📈 One specific recommendation for ${level} level\n\nBe warm, specific and practical.`;
    try{setFeedback(await callAI(prompt));}catch{setFeedback("Error. Please try again.");}
    setLoading(false);
  };

  return(<div style={{display:"flex",flexDirection:"column",gap:12}}>
    <div style={card}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:9}}><LvlBadge level={level}/><span style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b"}}>Daily Reading Aloud</span></div>
      <div style={{fontSize:"0.95rem",fontWeight:700,color:"#f1f5f9",marginBottom:10}}>{ex.title}</div>
      <div style={{fontSize:"0.85rem",color:"#cbd5e1",lineHeight:1.88,padding:"13px",background:"rgba(255,255,255,0.04)",borderRadius:12,marginBottom:12,fontStyle:"italic"}}>{ex.text}</div>
      <button onClick={()=>speakText(ex.text,apiKey,0.78)} style={{background:`${accent}18`,border:`1px solid ${accent}44`,color:accent,borderRadius:10,padding:"8px 15px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.77rem",fontWeight:600,marginBottom:12}}>
        🔊 {lang==="en"?"Listen first (model pronunciation)":"Écouter d'abord (prononciation modèle)"}
      </button>
      <div style={{...card,background:"rgba(129,140,248,0.08)",borderLeft:`3px solid ${accent}`,marginBottom:12}}>
        <div style={{fontSize:"0.6rem",letterSpacing:"0.16em",textTransform:"uppercase",color:accent,marginBottom:4}}>📝 Task</div>
        <div style={{fontSize:"0.82rem",color:"#e2e8f0",lineHeight:1.65}}>{ex.task}</div>
      </div>
      <div style={{fontSize:"0.7rem",color:"#64748b",marginBottom:9}}>
        {lang==="en"?"① Listen  ② Read aloud  ③ Record below  ④ Get AI feedback":"① Écoute  ② Lis à voix haute  ③ Enregistre  ④ Reçois le feedback IA"}
      </div>
      <AudioRecorder onResult={handleRec} lang={lang} label={lang==="en"?"Record Myself Reading":"M'enregistrer"}/>
      {loading&&<div style={{marginTop:10,fontSize:"0.79rem",color:gold}}>⏳ {lang==="en"?"Generating feedback…":"Génération du feedback…"}</div>}
    </div>
    {feedback&&<div style={{...card,borderTop:`3px solid ${gold}`,background:"rgba(251,191,36,0.05)"}}>
      <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:gold,marginBottom:9}}>🤖 AI Reading Feedback</div>
      <div style={{fontSize:"0.83rem",color:"#cbd5e1",lineHeight:1.85,whiteSpace:"pre-wrap"}}>{feedback}</div>
    </div>}
  </div>);
}

/* ── Listening section ── */
function ListeningSection({level,lang}){
  const ex=DE.listening.find(e=>e.level===level)||DE.listening[0];
  const [answers,setAnswers]=useState(ex.questions.map(()=>""));
  const [feedback,setFeedback]=useState("");
  const [loading,setLoading]=useState(false);
  const [playing,setPlaying]=useState(false);
  const [showTranscript,setShowTranscript]=useState(false);
  const [listened,setListened]=useState(false);
  const uttRef=useRef(null);

  useEffect(()=>{
    const newEx=DE.listening.find(e=>e.level===level)||DE.listening[0];
    setAnswers(newEx.questions.map(()=>""));
    setFeedback("");setShowTranscript(false);setListened(false);setPlaying(false);
    if(window.speechSynthesis)window.speechSynthesis.cancel();
  },[level]);

  const playAudio=()=>{
    if(!window.speechSynthesis){alert("Use Chrome or Edge for audio playback.");return;}
    window.speechSynthesis.cancel();
    const rate={A1:0.72,A2:0.78,B1:0.82,B2:0.88,C1:0.92,C2:0.95}[level]||0.82;
    const u=new SpeechSynthesisUtterance(ex.transcript);
    u.lang="en-US";u.rate=rate;u.pitch=1;
    const vs=window.speechSynthesis.getVoices();
    const preferred=["Microsoft Aria Online","Microsoft Jenny Online","Samantha","Karen","Google US English"];
    for(const name of preferred){const v=vs.find(x=>x.name.includes(name));if(v){u.voice=v;break;}}
    u.onstart=()=>setPlaying(true);
    u.onend=()=>{setPlaying(false);setListened(true);};
    u.onerror=()=>setPlaying(false);
    uttRef.current=u;
    window.speechSynthesis.speak(u);
  };

  const stopAudio=()=>{
    window.speechSynthesis.cancel();setPlaying(false);
  };

  const submit=async()=>{
    setLoading(true);setFeedback("");
    const qa=ex.questions.map((q,i)=>`Q${i+1}: ${q}\nAnswer: ${answers[i]||"(no answer)"}`).join("\n\n");
    const prompt=`You are an expert English listening coach. A ${level} level learner listened to this audio dialogue titled "${ex.title}" and answered comprehension questions:\n\nDIALOGUE:\n${ex.transcript}\n\nLEARNER'S ANSWERS:\n${qa}\n\nProvide in ${lang==="fr"?"French":"English"}:\n1. ✅ Confirm what they understood correctly\n2. 🔧 Gently correct any gaps or errors\n3. 💡 One listening tip for ${level} level\n4. 🌟 Encouragement`;
    try{setFeedback(await callAI(prompt));}catch{setFeedback("Error. Please try again.");}
    setLoading(false);
  };

  const listenLabel={A1:"Slowly & clearly",A2:"Clear pace",B1:"Natural pace",B2:"Conversational",C1:"Academic pace",C2:"Debate pace"}[level]||"Natural";

  return(<div style={{display:"flex",flexDirection:"column",gap:12}}>
    <div style={card}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:9}}>
        <LvlBadge level={level}/>
        <span style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b"}}>Daily Listening — Built-in Audio</span>
      </div>
      <div style={{fontSize:"0.95rem",fontWeight:700,color:"#f1f5f9",marginBottom:4}}>{ex.title}</div>
      <div style={{fontSize:"0.72rem",color:"#64748b",marginBottom:14}}>🌍 {lang==="en"?"Works everywhere — no internet platform needed":"Fonctionne partout — aucune plateforme externe requise"}</div>

      {/* instructions */}
      <div style={{...card,background:"rgba(129,140,248,0.08)",borderLeft:`3px solid ${accent}`,marginBottom:14}}>
        <div style={{fontSize:"0.7rem",color:"#94a3b8",lineHeight:1.7}}>
          {lang==="en"
            ?"① Press Play to listen  ② Do NOT read along — listen only  ③ You can listen up to 3 times  ④ Answer the questions below  ⑤ Reveal the transcript to check"
            :"① Appuie sur Lecture pour écouter  ② N'lis pas le texte — écoute seulement  ③ Tu peux écouter jusqu'à 3 fois  ④ Réponds aux questions  ⑤ Révèle la transcription pour vérifier"}
        </div>
      </div>

      {/* audio controls */}
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:14,flexWrap:"wrap"}}>
        {!playing
          ?<button onClick={playAudio} style={{display:"flex",alignItems:"center",gap:8,background:accent,color:"#070512",border:"none",borderRadius:11,padding:"11px 22px",fontSize:"0.85rem",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif"}}>
            ▶ {lang==="en"?"Play Audio":"Lecture"} <span style={{fontSize:"0.72rem",opacity:0.75}}>({listenLabel})</span>
          </button>
          :<button onClick={stopAudio} style={{display:"flex",alignItems:"center",gap:8,background:"rgba(129,140,248,0.15)",color:accent,border:`1px solid ${accent}44`,borderRadius:11,padding:"11px 22px",fontSize:"0.85rem",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif"}}>
            ⏹ {lang==="en"?"Stop":"Arrêter"}
            <span style={{width:8,height:8,borderRadius:"50%",background:"#ef4444",display:"inline-block",animation:"blink 1s infinite"}}/>
          </button>
        }
        {listened&&<span style={{fontSize:"0.75rem",color:"#34d399"}}>✓ {lang==="en"?"Listened!":"Écouté !"}</span>}
      </div>

      {/* questions */}
      <div style={{marginBottom:12}}>
        <div style={{fontSize:"0.6rem",letterSpacing:"0.16em",textTransform:"uppercase",color:accent,marginBottom:10}}>
          📝 {lang==="en"?"Comprehension Questions":"Questions de compréhension"}
        </div>
        {ex.questions.map((q,i)=>(
          <div key={i} style={{marginBottom:11}}>
            <div style={{fontSize:"0.8rem",color:"#e2e8f0",marginBottom:5,fontWeight:600}}>{i+1}. {q}</div>
            <textarea value={answers[i]} onChange={e=>{const a=[...answers];a[i]=e.target.value;setAnswers(a);}}
              placeholder={lang==="en"?"Write your answer…":"Écris ta réponse…"} rows={2}
              style={{width:"100%",background:"rgba(255,255,255,0.06)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:9,padding:"8px 11px",color:"#f1f5f9",fontSize:"0.81rem",fontFamily:"'Sora',sans-serif",outline:"none",resize:"vertical",boxSizing:"border-box",lineHeight:1.55}}/>
          </div>
        ))}
      </div>

      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:14}}>
        <button onClick={submit} disabled={loading||answers.every(a=>!a.trim())}
          style={{background:gold,color:"#070512",border:"none",borderRadius:10,padding:"9px 18px",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.81rem",opacity:answers.some(a=>a.trim())?1:.5}}>
          {loading?(lang==="en"?"Checking…":"Vérification…"):(lang==="en"?"Check My Answers 🤖":"Vérifier mes réponses 🤖")}
        </button>
        <button onClick={()=>setShowTranscript(s=>!s)}
          style={{background:"rgba(255,255,255,0.06)",border:"1px solid rgba(255,255,255,0.1)",color:"#94a3b8",borderRadius:10,padding:"9px 16px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.78rem"}}>
          {showTranscript?(lang==="en"?"Hide transcript":"Masquer"):(lang==="en"?"Show transcript":"Voir la transcription")}
        </button>
      </div>

      {/* transcript reveal */}
      {showTranscript&&<div style={{padding:"14px",background:"rgba(255,255,255,0.04)",border:"1px solid rgba(255,255,255,0.08)",borderRadius:12}}>
        <div style={{fontSize:"0.6rem",letterSpacing:"0.16em",textTransform:"uppercase",color:"#64748b",marginBottom:8}}>Transcript</div>
        <div style={{fontSize:"0.82rem",color:"#cbd5e1",lineHeight:1.85,whiteSpace:"pre-line"}}>{ex.transcript}</div>
      </div>}
    </div>

    {feedback&&<div style={{...card,borderTop:`3px solid ${gold}`,background:"rgba(251,191,36,0.05)"}}>
      <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:gold,marginBottom:9}}>🤖 AI Listening Feedback</div>
      <div style={{fontSize:"0.83rem",color:"#cbd5e1",lineHeight:1.85,whiteSpace:"pre-wrap"}}>{feedback}</div>
    </div>}
  </div>);
}

/* ── Speaking section ── */
function SpeakingSection({level,lang}){
  const ex=DE.speaking.find(e=>e.level===level)||DE.speaking[0];
  const [feedback,setFeedback]=useState("");
  const [loading,setLoading]=useState(false);

  const handleRec=async(selfNote,duration)=>{
    setLoading(true);setFeedback("");
    const prompt=`You are an expert English speaking coach. A ${level} level learner recorded themselves for ${duration}s on: "${ex.topic}"\n\nPrompt: "${ex.prompt}"\n${selfNote?`Notes: "${selfNote}"`:""}\n\nProvide in ${lang==="fr"?"French":"English"}:\n1. 🌟 Encouragement\n2. 🎯 Key grammar and vocabulary structures for this topic at ${level}\n3. 🔤 Common errors at ${level} to avoid on this topic\n4. 💬 2–3 model phrases that would score well\n5. 📈 One key improvement goal`;
    try{setFeedback(await callAI(prompt));}catch{setFeedback("Error. Please try again.");}
    setLoading(false);
  };

  return(<div style={{display:"flex",flexDirection:"column",gap:12}}>
    <div style={{...card,borderLeft:`3px solid ${LEVEL_COLOR[level]}`}}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}><LvlBadge level={level}/><span style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b"}}>Speaking Topic</span></div>
      <div style={{fontSize:"1rem",fontWeight:700,color:"#f1f5f9",marginBottom:7}}>{ex.topic}</div>
      <div style={{fontSize:"0.83rem",color:"#94a3b8",lineHeight:1.65,marginBottom:9}}>{ex.prompt}</div>
      {ex.tips.map((tip,i)=><div key={i} style={{fontSize:"0.73rem",color:"#64748b",marginBottom:3}}>💡 {tip}</div>)}
    </div>
    <div style={card}>
      <div style={{fontSize:"0.7rem",color:"#64748b",marginBottom:9}}>{lang==="en"?"Record yourself speaking on this topic:":"Enregistre-toi en parlant de ce sujet :"}</div>
      <AudioRecorder onResult={handleRec} lang={lang}/>
      {loading&&<div style={{marginTop:9,fontSize:"0.79rem",color:gold}}>⏳ {lang==="en"?"Generating feedback…":"Génération…"}</div>}
    </div>
    {feedback&&<div style={{...card,borderTop:`3px solid ${gold}`,background:"rgba(251,191,36,0.05)"}}>
      <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:gold,marginBottom:9}}>🤖 AI Speaking Feedback</div>
      <div style={{fontSize:"0.83rem",color:"#cbd5e1",lineHeight:1.85,whiteSpace:"pre-wrap"}}>{feedback}</div>
    </div>}
  </div>);
}

/* ── Coach dashboard ── */
function CoachDashboard({lang}){
  const [pin,setPin]=useState("");
  const [unlocked,setUnlocked]=useState(false);
  const [reports,setReports]=useState([]);
  const COACH_PIN="2024";

  const shareReport=()=>{
    const name=LS.get("learnerName","Unknown");
    const level=LS.get("level","?");
    const efScore=LS.get("efScore",null);
    const tasks=LS.get("tasks",[]);
    const done=tasks.filter(t=>t.done).length;
    const sess=LS.get(`sess-${weekKey()}`,0);
    const goals=LS.get(`goals-${weekKey()}`,"");
    const key=`report_${name.replace(/\s+/g,"_")}_${weekKey()}`;
    LS.set(key,{name,level,efScore,tasksTotal:tasks.length,tasksDone:done,sessions:sess,goals,date:todayStr(),week:weekKey()});
    alert(lang==="en"?"✅ Report shared with coach!":"✅ Rapport partagé avec le coach !");
  };

  useEffect(()=>{
    if(!unlocked)return;
    const found=[];
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);
      if(k&&k.startsWith("report_")){try{const d=JSON.parse(localStorage.getItem(k));if(d)found.push(d);}catch{}}
    }
    setReports(found.sort((a,b)=>b.date.localeCompare(a.date)));
  },[unlocked]);

  return(<div style={{display:"flex",flexDirection:"column",gap:12}}>
    <div style={{...card,background:"rgba(129,140,248,0.07)",borderTop:`3px solid ${accent}`}}>
      <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:accent,marginBottom:7}}>{lang==="en"?"Share Your Progress":"Partager ta Progression"}</div>
      <div style={{fontSize:"0.81rem",color:"#94a3b8",marginBottom:11,lineHeight:1.6}}>
        {lang==="en"?"Click below to share your weekly report with your coach.":"Clique ci-dessous pour partager ton rapport hebdomadaire avec ton coach."}
      </div>
      <button onClick={shareReport} style={{background:accent,color:"#070512",border:"none",borderRadius:11,padding:"11px 20px",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.83rem"}}>
        📤 {lang==="en"?"Share My Weekly Report":"Partager mon rapport"}
      </button>
    </div>
    <div style={{display:"flex",alignItems:"center",gap:10}}>
      <div style={{flex:1,height:1,background:"rgba(255,255,255,0.06)"}}/>
      <span style={{fontSize:"0.66rem",color:"#334155"}}>{lang==="en"?"COACH ACCESS":"ACCÈS COACH"}</span>
      <div style={{flex:1,height:1,background:"rgba(255,255,255,0.06)"}}/>
    </div>
    {!unlocked?<div style={{...card,textAlign:"center"}}>
      <div style={{fontSize:"1.5rem",marginBottom:8}}>🔐</div>
      <div style={{fontSize:"0.81rem",color:"#64748b",marginBottom:11}}>{lang==="en"?"Enter coach PIN:":"Code coach :"}</div>
      <input type="password" value={pin} onChange={e=>setPin(e.target.value)} onKeyDown={e=>e.key==="Enter"&&(pin===COACH_PIN?setUnlocked(true):alert("Incorrect PIN"))} placeholder="PIN"
        style={{background:"rgba(255,255,255,0.07)",border:"1px solid rgba(255,255,255,0.12)",borderRadius:10,padding:"10px 14px",color:"#f1f5f9",fontSize:"1rem",fontFamily:"'Sora',sans-serif",outline:"none",width:110,textAlign:"center",marginBottom:10,display:"block",marginLeft:"auto",marginRight:"auto"}}/>
      <button onClick={()=>pin===COACH_PIN?setUnlocked(true):alert("Incorrect PIN")} style={{background:"rgba(129,140,248,0.15)",border:"1px solid rgba(129,140,248,0.3)",color:accent,borderRadius:10,padding:"9px 20px",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.81rem"}}>
        {lang==="en"?"Coach Login":"Connexion Coach"}
      </button>
      <div style={{fontSize:"0.64rem",color:"#334155",marginTop:7}}>Default PIN: 2024</div>
    </div>
    :<div style={{...card,borderTop:`3px solid ${accent}`}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:13}}>
        <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:accent}}>Coach Dashboard</div>
        <button onClick={()=>setUnlocked(false)} style={{background:"none",border:"none",color:"#64748b",cursor:"pointer",fontSize:"0.73rem",fontFamily:"'Sora',sans-serif"}}>Log out</button>
      </div>
      {reports.length===0
        ?<div style={{color:"#475569",fontSize:"0.81rem",textAlign:"center",padding:"14px 0"}}>{lang==="en"?"No reports yet. Ask learners to share.":"Aucun rapport."}</div>
        :<div style={{display:"flex",flexDirection:"column",gap:9}}>
          {reports.map((r,i)=>(
            <div key={i} style={{...card,background:"rgba(255,255,255,0.03)"}}>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:6,marginBottom:6}}>
                <div style={{fontWeight:600,fontSize:"0.87rem"}}>{r.name} <LvlBadge level={r.level}/> {r.efScore&&<span style={{fontSize:"0.67rem",color:"#64748b"}}>EF {r.efScore}</span>}</div>
                <div style={{fontSize:"0.65rem",color:"#64748b"}}>{r.date}</div>
              </div>
              <div style={{display:"flex",gap:14}}>
                <div><span style={{fontSize:"1.2rem",fontWeight:700,color:accent}}>{r.tasksDone}/{r.tasksTotal}</span><div style={{fontSize:"0.61rem",color:"#64748b"}}>{lang==="en"?"tasks":"tâches"}</div></div>
                <div><span style={{fontSize:"1.2rem",fontWeight:700,color:gold}}>{r.sessions}</span><div style={{fontSize:"0.61rem",color:"#64748b"}}>sessions</div></div>
              </div>
              {r.goals&&<div style={{fontSize:"0.75rem",color:"#94a3b8",fontStyle:"italic",borderTop:"1px solid rgba(255,255,255,0.06)",paddingTop:6,marginTop:6}}>🎯 {r.goals.slice(0,120)}{r.goals.length>120?"…":""}</div>}
            </div>
          ))}
        </div>
      }
    </div>}
  </div>);
}

/* ══════════════════════════════
   SETTINGS PANEL (ElevenLabs key)
══════════════════════════════ */
function SettingsPanel({lang}){
  const [currentVoice,setCurrentVoice]=useState("");

  useEffect(()=>{
    const detect=()=>{
      const vs=window.speechSynthesis.getVoices();
      const preferred=["Microsoft Aria Online","Microsoft Jenny Online","Microsoft Sonia Online","Microsoft Libby Online","Microsoft Mia Online","Microsoft Zira","Samantha","Karen","Moira","Google US English","Google UK English Female"];
      for(const name of preferred){const v=vs.find(x=>x.name.includes(name));if(v){setCurrentVoice(v.name);return;}}
      const fallback=vs.find(x=>x.lang==="en-US")||vs.find(x=>x.lang.startsWith("en-"));
      setCurrentVoice(fallback?fallback.name:"No English voice found");
    };
    if(window.speechSynthesis.getVoices().length>0)detect();
    else window.speechSynthesis.onvoiceschanged=()=>{detect();window.speechSynthesis.onvoiceschanged=null;};
  },[]);

  const testVoice=()=>speakText("Hello! Welcome to AF English. This is your voice for today.",null,0.82);

  return(<div style={{display:"flex",flexDirection:"column",gap:12}}>
    <div style={{...card,borderTop:`3px solid ${accent}`}}>
      <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:accent,marginBottom:10}}>
        🔊 {lang==="en"?"Voice Settings":"Paramètres Voix"}
      </div>

      {/* current voice */}
      <div style={{...card,background:"rgba(129,140,248,0.08)",borderLeft:`3px solid ${accent}`,marginBottom:14}}>
        <div style={{fontSize:"0.68rem",color:"#64748b",marginBottom:4}}>{lang==="en"?"Active voice on your device:":"Voix active sur ton appareil :"}</div>
        <div style={{fontSize:"0.86rem",color:"#f1f5f9",fontWeight:600,marginBottom:8}}>{currentVoice||"Detecting…"}</div>
        <button onClick={testVoice} style={{background:`${accent}20`,border:`1px solid ${accent}44`,color:accent,borderRadius:9,padding:"7px 16px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.78rem",fontWeight:600}}>
          🔊 {lang==="en"?"Test voice":"Tester la voix"}
        </button>
      </div>

      {/* tips by device */}
      <div style={{...card,background:"rgba(251,191,36,0.06)",borderLeft:`3px solid ${gold}`,marginBottom:14}}>
        <div style={{fontSize:"0.68rem",color:gold,marginBottom:7,fontWeight:600}}>
          💡 {lang==="en"?"How to get a better voice:":"Comment obtenir une meilleure voix :"}
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          {[
            {device:"Windows",tip:lang==="en"?"Use Microsoft Edge browser — it has 'Microsoft Aria Online', the most natural voice.":"Utilise le navigateur Microsoft Edge — il a 'Microsoft Aria Online', la voix la plus naturelle."},
            {device:"Mac / iPhone",tip:lang==="en"?"Use Safari — it uses Apple's 'Samantha' or 'Siri' voice, which sounds very natural.":"Utilise Safari — il utilise la voix Apple 'Samantha', très naturelle."},
            {device:"Android",tip:lang==="en"?"Use Chrome — go to Settings → Accessibility → Text-to-speech → install 'Google Text-to-Speech' engine.":"Utilise Chrome → Paramètres → Accessibilité → Synthèse vocale → installe 'Google Text-to-Speech'."},
          ].map((row,i)=>(
            <div key={i} style={{display:"flex",gap:8}}>
              <span style={{fontSize:"0.68rem",padding:"2px 8px",borderRadius:6,background:"rgba(255,255,255,0.07)",color:"#94a3b8",fontWeight:600,flexShrink:0,height:"fit-content"}}>{row.device}</span>
              <span style={{fontSize:"0.78rem",color:"#cbd5e1",lineHeight:1.6}}>{row.tip}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ElevenLabs note */}
      <div style={{...card,background:"rgba(255,255,255,0.03)",borderLeft:"3px solid rgba(255,255,255,0.12)"}}>
        <div style={{fontSize:"0.68rem",color:"#64748b",marginBottom:5,fontWeight:600}}>
          {lang==="en"?"About ElevenLabs:":"À propos d'ElevenLabs :"}
        </div>
        <div style={{fontSize:"0.78rem",color:"#64748b",lineHeight:1.65}}>
          {lang==="en"
            ?"ElevenLabs offers the most human-sounding voices but their API cannot be called directly from a browser for security reasons. It requires a backend server. This will be available in Phase 2 of AF English (the full platform with accounts and subscriptions)."
            :"ElevenLabs offre les voix les plus humaines, mais leur API ne peut pas être appelée directement depuis un navigateur pour des raisons de sécurité. Il faut un serveur backend. Ce sera disponible en Phase 2 d'AF English (la plateforme complète avec comptes et abonnements)."}
        </div>
      </div>
    </div>
  </div>);
}

/* ══════════════════════════════
   MAIN APP
══════════════════════════════ */
export default function App(){
  const [screen,setScreen]=useState(()=>LS.get("level",null)?"app":"name");
  const [learnerName,setLearnerName]=useState(()=>LS.get("learnerName",""));
  const [lang,setLang]=useState(()=>LS.get("lang","en"));
  const [level,setLevel]=useState(()=>LS.get("level",null));
  const [apiKey,setApiKey]=useState(()=>LS.get("elevenlabsKey",""));
  const [tab,setTab]=useState(0);
  const [tasks,setTasks]=useState(()=>LS.get("tasks",[]));
  const [newText,setNewText]=useState(""); const [newPrio,setNewPrio]=useState("medium");
  const [focusSecs,setFocusSecs]=useState(300); const [remaining,setRemaining]=useState(300);
  const [running,setRunning]=useState(false); const [timerDone,setTimerDone]=useState(false);
  const [activity,setActivity]=useState(null);
  const [sessions,setSessions]=useState(()=>LS.get(`sess-${weekKey()}`,0));
  const [goals,setGoals]=useState(()=>LS.get(`goals-${weekKey()}`,""));
  const [goalsDraft,setGoalsDraft]=useState("");
  const [showSunday,setShowSunday]=useState(isSunday());
  const [exTab,setExTab]=useState(0);
  const [shadowIdx,setShadowIdx]=useState(0);
  const [writingText,setWritingText]=useState(""); const [writingFeedback,setWritingFeedback]=useState(""); const [writingLoading,setWritingLoading]=useState(false);
  const intervalRef=useRef(null);
  const alarmPlayedRef=useRef(false);

  const T={
    en:{brand:"AF ENGLISH",tagline:"Your Daily English Productivity Dashboard",
      tabs:["Tasks","Focus","Exercises","Speaking","Vocab","Week","Coach","⚙️"],
      addPlaceholder:"Add a task…",addBtn:"Add",noTasks:"No tasks yet!",
      focusChoose:"1. Choose your activity",focusTimer:"2. Set time & start",
      focusStart:"Start Session",focusPause:"Pause",focusReset:"Reset",focusDone:"Time's up! Great work 🎉",
      quoteLabel:"Thought of the Day",lang:"FR",sessionCount:"Sessions this week",
      sundayMsg:"It's Sunday! Review your week and plan the next one. 🌟",
      weeklyGoals:"My Goals for This Week",weeklyGoalsPlaceholder:"Write your English goals…",
      weeklyGoalsSave:"Save",weeklyEdit:"Edit",weeklyDone:"Tasks done",weeklySessions:"Sessions",
      exTabs:["Reading","Writing","Listening","Shadowing"],
      submitWriting:"Get AI Feedback 🤖",writingLoading:"Analysing…",writingFeedbackTitle:"🤖 AI Writing Feedback",
      shadowListen:"🔊 Listen",practiceChallenge:"🎯 Practice Challenge",
    },
    fr:{brand:"AF ENGLISH",tagline:"Ton Tableau de Bord Productivité en Anglais",
      tabs:["Tâches","Focus","Exercices","Speaking","Vocab","Semaine","Coach","⚙️"],
      addPlaceholder:"Ajouter une tâche…",addBtn:"Ajouter",noTasks:"Aucune tâche !",
      focusChoose:"1. Choisis ton activité",focusTimer:"2. Durée & démarrage",
      focusStart:"Démarrer",focusPause:"Pause",focusReset:"Réinitialiser",focusDone:"Temps écoulé ! Excellent travail 🎉",
      quoteLabel:"Pensée du Jour",lang:"EN",sessionCount:"Sessions cette semaine",
      sundayMsg:"C'est dimanche ! Fais le bilan de ta semaine. 🌟",
      weeklyGoals:"Mes objectifs de la semaine",weeklyGoalsPlaceholder:"Tes objectifs en anglais…",
      weeklyGoalsSave:"Enregistrer",weeklyEdit:"Modifier",weeklyDone:"Tâches accomplies",weeklySessions:"Sessions",
      exTabs:["Lecture","Écriture","Écoute","Shadowing"],
      submitWriting:"Obtenir le feedback IA 🤖",writingLoading:"Analyse…",writingFeedbackTitle:"🤖 Feedback IA — Écriture",
      shadowListen:"🔊 Écouter",practiceChallenge:"🎯 Défi de pratique",
    },
  };
  const t=T[lang];
  const lvl=level||"A1";

  const THOUGHTS={
    en:["The only way to learn a language is to use it — starting today.","Every English word you learn opens a new door.","Mistakes are proof that you are trying. Keep going.","Fluency is built one conversation at a time.","Your accent is not a barrier — your silence is.","Small daily efforts create extraordinary results.","Speak English today even if your voice shakes."],
    fr:["La seule façon d'apprendre une langue, c'est de l'utiliser.","Chaque mot anglais que tu apprends ouvre une nouvelle porte.","Les erreurs sont la preuve que tu essaies. Continue.","La fluidité se construit une conversation à la fois.","Ton accent n'est pas un obstacle — ton silence l'est.","De petits efforts quotidiens créent des résultats extraordinaires.","Parle anglais aujourd'hui, même si ta voix tremble."],
  };
  const thought=THOUGHTS[lang][dayOfYear()%THOUGHTS[lang].length];

  const ACTS={
    en:[{id:"speaking",icon:"🗣️",label:"Speaking",color:"#818cf8",desc:"Speak in English for the full session. No stopping!",tip:"Describe your day, give your opinion, tell a story."},{id:"reading",icon:"📖",label:"Reading",color:"#34d399",desc:"Read an English text from start to finish without stopping.",tip:"Article, blog post, book chapter — your choice."},{id:"writing",icon:"✍️",label:"Writing",color:"#f472b6",desc:"Write in English without stopping. Let the words flow.",tip:"Goals, a story, your week — anything on your mind."},{id:"listening",icon:"🎧",label:"Listening",color:"#fbbf24",desc:"Listen to English audio with complete focus.",tip:"Podcast, YouTube, song, audiobook — your choice."}],
    fr:[{id:"speaking",icon:"🗣️",label:"Expression orale",color:"#818cf8",desc:"Parle en anglais pendant toute la durée — sans t'arrêter !",tip:"Décris ta journée, donne ton avis, raconte une histoire."},{id:"reading",icon:"📖",label:"Lecture",color:"#34d399",desc:"Lis un texte anglais sans t'arrêter.",tip:"Article, blog, chapitre de livre — à ton choix."},{id:"writing",icon:"✍️",label:"Écriture",color:"#f472b6",desc:"Écris en anglais sans t'arrêter.",tip:"Objectifs, histoire, ta semaine."},{id:"listening",icon:"🎧",label:"Écoute active",color:"#fbbf24",desc:"Écoute de l'audio anglais avec toute ton attention.",tip:"Podcast, YouTube, chanson, livre audio."}],
  };
  const acts=ACTS[lang]; const selAct=activity!==null?acts[activity]:null;

  useEffect(()=>{LS.set("tasks",tasks);},[tasks]);
  useEffect(()=>{LS.set("lang",lang);},[lang]);
  useEffect(()=>{LS.set(`sess-${weekKey()}`,sessions);},[sessions]);
  useEffect(()=>{LS.set(`goals-${weekKey()}`,goals);},[goals]);
  useEffect(()=>{if(level)LS.set("level",level);},[level]);
  useEffect(()=>{if(learnerName)LS.set("learnerName",learnerName);},[learnerName]);
  useEffect(()=>{if(window.speechSynthesis)window.speechSynthesis.getVoices();},[]);

  /* ── TIMER with guaranteed alarm ── */
  useEffect(()=>{
    if(!running){
      clearInterval(intervalRef.current);
      return;
    }
    alarmPlayedRef.current=false;
    intervalRef.current=setInterval(()=>{
      setRemaining(r=>{
        if(r<=1){
          clearInterval(intervalRef.current);
          setRunning(false);
          setTimerDone(true);
          setSessions(s=>s+1);
          // play alarm once
          if(!alarmPlayedRef.current){
            alarmPlayedRef.current=true;
            playAlarm();
          }
          return 0;
        }
        return r-1;
      });
    },1000);
    return()=>clearInterval(intervalRef.current);
  },[running]);

  const selectFocus=s=>{setRunning(false);setTimerDone(false);setFocusSecs(s);setRemaining(s);alarmPlayedRef.current=false;};
  const addTask=()=>{if(!newText.trim())return;setTasks(ts=>[...ts,{id:Date.now(),text:newText.trim(),priority:newPrio,done:false,week:weekKey()}]);setNewText("");setNewPrio("medium");};
  const toggleTask=id=>setTasks(ts=>ts.map(t=>t.id===id?{...t,done:!t.done}:t));
  const deleteTask=id=>setTasks(ts=>ts.filter(t=>t.id!==id));
  const changePrio=(id,p)=>setTasks(ts=>ts.map(t=>t.id===id?{...t,priority:p}:t));

  const weekTasks=tasks.filter(t=>t.week===weekKey());
  const weekDone=weekTasks.filter(t=>t.done).length;
  const allDone=tasks.filter(t=>t.done).length;
  const mins=String(Math.floor(remaining/60)).padStart(2,"0");
  const secs=String(remaining%60).padStart(2,"0");
  const timerPct=focusSecs?1-remaining/focusSecs:0;
  const writeEx=DE.writing.find(e=>e.level===lvl)||DE.writing[0];
  const shadowData=DE.shadowing.find(e=>e.level===lvl)||DE.shadowing[0];
  const shadowPhrase=shadowData.phrases[shadowIdx%shadowData.phrases.length];
  const idiomEx=DE.idiom.find(e=>e.level===lvl)||DE.idiom[0];

  const submitWriting=async()=>{
    if(!writingText.trim())return;
    setWritingLoading(true);setWritingFeedback("");
    const prompt=`You are an expert English writing coach. A ${lvl} level learner completed: "${writeEx.prompt}"\n\nResponse:\n"${writingText}"\n\nProvide in ${lang==="fr"?"French":"English"}:\n1. 🌟 What they did well\n2. 🔧 3 errors with corrections\n3. ✨ 2 improved phrases\n4. 📈 Band estimate + one key tip`;
    try{setWritingFeedback(await callAI(prompt));}catch{setWritingFeedback("Error. Please try again.");}
    setWritingLoading(false);
  };

  const BG="linear-gradient(145deg,#070512 0%,#0d0a28 55%,#070512 100%)";

  /* NAME SCREEN */
  if(screen==="name")return(
    <div style={{minHeight:"100vh",background:BG,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"28px 16px",fontFamily:"'Sora',sans-serif",color:"#f1f5f9",textAlign:"center",boxSizing:"border-box"}}>
      <link href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;600;700&family=Fraunces:ital,opsz,wght@0,9..144,700;1,9..144,400&display=swap" rel="stylesheet"/>
      <div style={{display:"inline-flex",alignItems:"center",gap:10,marginBottom:24}}>
        <div style={{width:40,height:40,borderRadius:11,background:`linear-gradient(135deg,${accent},#6366f1)`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:"0.85rem",fontWeight:800,color:"#fff"}}>AF</div>
        <span style={{fontSize:"1.3rem",fontFamily:"'Fraunces',serif",fontWeight:700,letterSpacing:"0.06em"}}>AF ENGLISH</span>
      </div>
      <div style={{fontSize:"1.4rem",fontFamily:"'Fraunces',serif",fontWeight:700,marginBottom:8}}>Welcome! What's your name?</div>
      <div style={{fontSize:"0.84rem",color:"#64748b",marginBottom:28}}>Your personalised English learning journey starts here.</div>
      <input value={learnerName} onChange={e=>setLearnerName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&learnerName.trim()&&setScreen("efset")} placeholder="Your first name…"
        style={{background:"rgba(255,255,255,0.07)",border:"1px solid rgba(255,255,255,0.12)",borderRadius:12,padding:"13px 18px",color:"#f1f5f9",fontSize:"1rem",fontFamily:"'Sora',sans-serif",outline:"none",width:"100%",maxWidth:320,marginBottom:16,boxSizing:"border-box",textAlign:"center"}}/>
      <button onClick={()=>learnerName.trim()&&setScreen("efset")} disabled={!learnerName.trim()} style={{background:accent,color:"#070512",border:"none",borderRadius:12,padding:"13px 32px",fontSize:"0.95rem",fontWeight:700,cursor:learnerName.trim()?"pointer":"not-allowed",fontFamily:"'Sora',sans-serif",opacity:learnerName.trim()?1:.5}}>
        Continue →
      </button>
    </div>
  );

  if(screen==="efset")return <EFSetScreen name={learnerName} onComplete={(lv,score)=>{setLevel(lv);LS.set("efScore",score);setScreen("app");}}/>;

  /* ═══════ MAIN DASHBOARD ═══════ */
  return(
    <div style={{minHeight:"100vh",background:BG,fontFamily:"'Sora',sans-serif",color:"#f1f5f9",padding:"18px 14px",boxSizing:"border-box"}}>
      <link href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400;600;700&family=Fraunces:ital,opsz,wght@0,9..144,700;1,9..144,400&display=swap" rel="stylesheet"/>

      {showSunday&&<div style={{...card,background:"rgba(99,102,241,0.15)",border:"1px solid rgba(129,140,248,0.35)",marginBottom:13,display:"flex",alignItems:"flex-start",gap:10}}>
        <div style={{flex:1,fontSize:"0.82rem",color:"#c7d2fe",lineHeight:1.65}}>{t.sundayMsg}</div>
        <button onClick={()=>setShowSunday(false)} style={{background:"none",border:"none",color:accent,cursor:"pointer",fontSize:"1.1rem"}}>✕</button>
      </div>}

      {/* HEADER */}
      <div style={{...card,marginBottom:13,display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:3}}>
            <div style={{width:30,height:30,borderRadius:8,background:`linear-gradient(135deg,${accent},#6366f1)`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:"0.7rem",fontWeight:800,color:"#fff"}}>AF</div>
            <span style={{fontSize:"0.95rem",fontFamily:"'Fraunces',serif",fontWeight:700,letterSpacing:"0.06em"}}>AF ENGLISH</span>
            {level&&<LvlBadge level={level}/>}
            {apiKey&&<span style={{fontSize:"0.6rem",color:"#34d399",padding:"1px 6px",borderRadius:6,border:"1px solid #34d39944"}}>🔊 EL</span>}
          </div>
          <div style={{fontSize:"0.6rem",color:"#475569"}}>Welcome back, {learnerName} 👋</div>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:7}}>
          <Ring value={allDone} max={tasks.length||1} color={accent}/>
          <div style={{display:"flex",flexDirection:"column",gap:3}}>
            <button onClick={()=>setLang(l=>l==="en"?"fr":"en")} style={{background:"rgba(129,140,248,0.14)",border:"1px solid rgba(129,140,248,0.28)",color:accent,borderRadius:8,padding:"5px 10px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.69rem",fontWeight:600}}>{t.lang}</button>
            <button onClick={()=>setScreen("efset")} style={{background:"rgba(255,255,255,0.05)",border:"1px solid rgba(255,255,255,0.08)",color:"#64748b",borderRadius:8,padding:"5px 10px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.63rem"}}>
              {lang==="en"?"Retake test":"Refaire le test"}
            </button>
          </div>
        </div>
      </div>

      {/* THOUGHT */}
      <div style={{...card,marginBottom:13,borderLeft:`3px solid ${gold}`,background:"rgba(251,191,36,0.05)"}}>
        <div style={{fontSize:"0.58rem",letterSpacing:"0.22em",textTransform:"uppercase",color:gold,marginBottom:4}}>{t.quoteLabel}</div>
        <div style={{fontSize:"0.83rem",color:"#cbd5e1",fontStyle:"italic",lineHeight:1.65}}>{thought}</div>
      </div>

      {/* TABS */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(8,1fr)",gap:4,marginBottom:13}}>
        {t.tabs.map((label,i)=>(
          <button key={i} onClick={()=>setTab(i)} style={{padding:"7px 0",borderRadius:9,border:"none",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.58rem",fontWeight:600,background:tab===i?accent:"rgba(255,255,255,0.05)",color:tab===i?"#070512":"#64748b",transition:"all 0.2s",lineHeight:1.25}}>{label}</button>
        ))}
      </div>

      {/* TASKS */}
      {tab===0&&<div style={card}>
        <div style={{display:"flex",gap:7,marginBottom:12,flexWrap:"wrap"}}>
          <input value={newText} onChange={e=>setNewText(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addTask()} placeholder={t.addPlaceholder} style={{flex:1,minWidth:110,background:"rgba(255,255,255,0.07)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:10,padding:"9px 11px",color:"#f1f5f9",fontSize:"0.81rem",fontFamily:"'Sora',sans-serif",outline:"none"}}/>
          <select value={newPrio} onChange={e=>setNewPrio(e.target.value)} style={{background:PRIORITY_BG[newPrio],border:`1px solid ${PRIORITY_COLOR[newPrio]}55`,borderRadius:10,padding:"9px 7px",color:PRIORITY_COLOR[newPrio],fontFamily:"'Sora',sans-serif",fontSize:"0.73rem",fontWeight:600,cursor:"pointer",outline:"none"}}>
            {["high","medium","low"].map(p=><option key={p} value={p} style={{background:"#0d0a28",color:PRIORITY_COLOR[p]}}>{p}</option>)}
          </select>
          <button onClick={addTask} style={{background:accent,color:"#070512",border:"none",borderRadius:10,padding:"9px 15px",cursor:"pointer",fontWeight:700,fontFamily:"'Sora',sans-serif"}}>{t.addBtn}</button>
        </div>
        {tasks.length===0&&<div style={{textAlign:"center",color:"#475569",fontSize:"0.81rem",padding:"13px 0"}}>{t.noTasks}</div>}
        <div style={{display:"flex",flexDirection:"column",gap:7}}>
          {tasks.map(task=>(
            <div key={task.id} style={{display:"flex",alignItems:"center",gap:8,padding:"10px 11px",background:task.done?"rgba(129,140,248,0.07)":"rgba(255,255,255,0.03)",border:`1px solid ${task.done?"rgba(129,140,248,0.2)":"rgba(255,255,255,0.07)"}`,borderRadius:11}}>
              <div onClick={()=>toggleTask(task.id)} style={{width:19,height:19,borderRadius:5,border:`2px solid ${task.done?accent:"#334155"}`,background:task.done?accent:"transparent",flexShrink:0,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>
                {task.done&&<span style={{color:"#070512",fontSize:"10px",fontWeight:800}}>✓</span>}
              </div>
              <span style={{flex:1,fontSize:"0.81rem",color:task.done?"#475569":"#e2e8f0",textDecoration:task.done?"line-through":"none",wordBreak:"break-word"}}>{task.text}</span>
              <select value={task.priority} onChange={e=>changePrio(task.id,e.target.value)} onClick={e=>e.stopPropagation()} style={{background:PRIORITY_BG[task.priority],border:`1px solid ${PRIORITY_COLOR[task.priority]}55`,borderRadius:7,padding:"2px 5px",color:PRIORITY_COLOR[task.priority],fontFamily:"'Sora',sans-serif",fontSize:"0.61rem",fontWeight:600,cursor:"pointer",outline:"none"}}>
                {["high","medium","low"].map(p=><option key={p} value={p} style={{background:"#0d0a28",color:PRIORITY_COLOR[p]}}>{p}</option>)}
              </select>
              <button onClick={()=>deleteTask(task.id)} style={{background:"none",border:"none",color:"#475569",cursor:"pointer",fontSize:"0.93rem",padding:"0 2px"}}>✕</button>
            </div>
          ))}
        </div>
      </div>}

      {/* FOCUS */}
      {tab===1&&<div style={{display:"flex",flexDirection:"column",gap:12}}>
        <div style={card}>
          <div style={{fontSize:"0.6rem",letterSpacing:"0.2em",textTransform:"uppercase",color:"#64748b",marginBottom:11}}>{t.focusChoose}</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
            {acts.map((a,i)=>(
              <div key={a.id} onClick={()=>setActivity(i)} style={{padding:"12px 10px",borderRadius:12,cursor:"pointer",border:`2px solid ${activity===i?a.color:"rgba(255,255,255,0.07)"}`,background:activity===i?`${a.color}15`:"rgba(255,255,255,0.03)",transition:"all 0.2s",textAlign:"center"}}>
                <div style={{fontSize:"1.5rem",marginBottom:4}}>{a.icon}</div>
                <div style={{fontSize:"0.74rem",fontWeight:700,color:activity===i?a.color:"#94a3b8"}}>{a.label}</div>
              </div>
            ))}
          </div>
        </div>
        {selAct&&<div style={{...card,borderLeft:`3px solid ${selAct.color}`,background:`${selAct.color}0d`}}>
          <div style={{fontSize:"0.81rem",color:"#e2e8f0",lineHeight:1.7,marginBottom:4}}>{selAct.desc}</div>
          <div style={{fontSize:"0.71rem",color:"#94a3b8",fontStyle:"italic"}}>💡 {selAct.tip}</div>
        </div>}
        <div style={{...card,textAlign:"center"}}>
          <div style={{fontSize:"0.6rem",letterSpacing:"0.2em",textTransform:"uppercase",color:"#64748b",marginBottom:12}}>{t.focusTimer}</div>
          {(()=>{const sz=155,r=63,c=2*Math.PI*r,col=selAct?selAct.color:accent;return(
            <div style={{display:"inline-flex",marginBottom:12}}>
              <svg width={sz} height={sz} viewBox={`0 0 ${sz} ${sz}`}>
                <circle cx={sz/2} cy={sz/2} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="10"/>
                <circle cx={sz/2} cy={sz/2} r={r} fill="none" stroke={timerDone?gold:col} strokeWidth="10" strokeDasharray={c} strokeDashoffset={c*(1-timerPct)} strokeLinecap="round" transform={`rotate(-90 ${sz/2} ${sz/2})`} style={{transition:"stroke-dashoffset 0.9s linear"}}/>
                <text x={sz/2} y={sz/2-3} textAnchor="middle" fontSize="25" fill={timerDone?gold:"#f1f5f9"} fontWeight="700" fontFamily="'Fraunces',serif">{mins}:{secs}</text>
                {selAct&&<text x={sz/2} y={sz/2+17} textAnchor="middle" fontSize="10" fill={col} fontFamily="'Sora',sans-serif">{selAct.icon} {selAct.label}</text>}
              </svg>
            </div>
          );})()}
          {/* alarm indicator */}
          {timerDone&&(
            <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:8,marginBottom:12}}>
              <div style={{fontSize:"1.8rem"}}>🔔</div>
              <div style={{color:gold,fontSize:"0.85rem",fontWeight:700}}>{t.focusDone}</div>
              <button onClick={()=>playAlarm()} style={{background:"rgba(251,191,36,0.15)",border:`1px solid ${gold}44`,color:gold,borderRadius:9,padding:"6px 14px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.75rem"}}>
                🔔 {lang==="en"?"Ring again":"Sonner à nouveau"}
              </button>
            </div>
          )}
          <div style={{display:"flex",gap:8,justifyContent:"center",marginBottom:12,flexWrap:"wrap"}}>
            {!running
              ?<button onClick={()=>{setTimerDone(false);setRunning(true);alarmPlayedRef.current=false;}} disabled={activity===null} style={{background:activity!==null?(selAct?.color||accent):"#334155",color:"#070512",border:"none",borderRadius:11,padding:"11px 20px",fontSize:"0.84rem",fontWeight:700,cursor:activity!==null?"pointer":"not-allowed",fontFamily:"'Sora',sans-serif",opacity:activity!==null?1:.45}}>▶ {t.focusStart}</button>
              :<button onClick={()=>setRunning(false)} style={{background:"rgba(255,255,255,0.1)",color:"#f1f5f9",border:"1px solid rgba(255,255,255,0.13)",borderRadius:11,padding:"11px 20px",fontSize:"0.84rem",fontWeight:700,cursor:"pointer",fontFamily:"'Sora',sans-serif"}}>⏸ {t.focusPause}</button>
            }
            <button onClick={()=>{setRunning(false);setTimerDone(false);setRemaining(focusSecs);alarmPlayedRef.current=false;}} style={{background:"transparent",color:"#64748b",border:"1px solid rgba(255,255,255,0.08)",borderRadius:11,padding:"11px 15px",fontSize:"0.84rem",cursor:"pointer",fontFamily:"'Sora',sans-serif"}}>↺ {t.focusReset}</button>
          </div>
          <div style={{display:"flex",gap:5,justifyContent:"center",flexWrap:"wrap"}}>
            {FOCUS_OPTIONS.map(opt=>(
              <button key={opt.s} onClick={()=>selectFocus(opt.s)} style={{background:focusSecs===opt.s?"rgba(129,140,248,0.18)":"rgba(255,255,255,0.05)",border:`1px solid ${focusSecs===opt.s?accent:"rgba(255,255,255,0.08)"}`,color:focusSecs===opt.s?accent:"#64748b",borderRadius:9,padding:"6px 11px",fontSize:"0.72rem",fontWeight:600,cursor:"pointer",fontFamily:"'Sora',sans-serif"}}>{opt.label}</button>
            ))}
          </div>
          <div style={{marginTop:11,fontSize:"0.69rem",color:"#475569"}}>{t.sessionCount}: <span style={{color:accent,fontWeight:700}}>{sessions}</span></div>
        </div>
      </div>}

      {/* EXERCISES */}
      {tab===2&&<div style={{display:"flex",flexDirection:"column",gap:12}}>
        <div style={{display:"flex",gap:5}}>
          {t.exTabs.map((label,i)=>(
            <button key={i} onClick={()=>setExTab(i)} style={{flex:1,padding:"8px 0",borderRadius:10,border:"none",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.64rem",fontWeight:600,background:exTab===i?accent:"rgba(255,255,255,0.05)",color:exTab===i?"#070512":"#64748b"}}>{label}</button>
          ))}
        </div>
        {exTab===0&&<ReadingSection level={lvl} lang={lang} apiKey={apiKey}/>}
        {exTab===1&&<div style={{display:"flex",flexDirection:"column",gap:11}}>
          <div style={card}>
            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}><LvlBadge level={lvl}/><span style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b"}}>Daily Writing</span></div>
            <div style={{fontSize:"0.94rem",fontWeight:700,color:"#f1f5f9",marginBottom:6}}>{writeEx.title}</div>
            <div style={{fontSize:"0.82rem",color:"#94a3b8",lineHeight:1.65,marginBottom:6}}>{writeEx.prompt}</div>
            <div style={{fontSize:"0.69rem",color:"#64748b",fontStyle:"italic",marginBottom:11}}>💡 {writeEx.tip}</div>
            <textarea value={writingText} onChange={e=>setWritingText(e.target.value)} placeholder="Write your answer here in English…" rows={7}
              style={{width:"100%",background:"rgba(255,255,255,0.06)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:11,padding:"11px 13px",color:"#f1f5f9",fontSize:"0.83rem",fontFamily:"'Sora',sans-serif",outline:"none",resize:"vertical",boxSizing:"border-box",lineHeight:1.65}}/>
            <button onClick={submitWriting} disabled={writingLoading||!writingText.trim()} style={{marginTop:9,background:gold,color:"#070512",border:"none",borderRadius:11,padding:"10px 18px",cursor:!writingLoading&&writingText.trim()?"pointer":"not-allowed",fontWeight:700,fontFamily:"'Sora',sans-serif",fontSize:"0.82rem",opacity:!writingLoading&&writingText.trim()?1:.5}}>
              {writingLoading?t.writingLoading:t.submitWriting}
            </button>
          </div>
          {writingFeedback&&<div style={{...card,borderTop:`3px solid ${gold}`,background:"rgba(251,191,36,0.05)"}}>
            <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:gold,marginBottom:8}}>{t.writingFeedbackTitle}</div>
            <div style={{fontSize:"0.82rem",color:"#cbd5e1",lineHeight:1.85,whiteSpace:"pre-wrap"}}>{writingFeedback}</div>
          </div>}
        </div>}
        {exTab===2&&<ListeningSection level={lvl} lang={lang}/>}
        {exTab===3&&<div style={{display:"flex",flexDirection:"column",gap:11}}>
          <div style={{...card,borderTop:`3px solid ${LEVEL_COLOR[lvl]}`}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}><LvlBadge level={lvl}/><span style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b"}}>Shadowing</span></div>
              <div style={{display:"flex",gap:5,alignItems:"center"}}>
                <button onClick={()=>setShadowIdx(i=>i===0?shadowData.phrases.length-1:i-1)} style={{background:"rgba(255,255,255,0.07)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:7,padding:"4px 8px",color:"#94a3b8",cursor:"pointer"}}>‹</button>
                <span style={{color:"#64748b",fontSize:"0.69rem"}}>{shadowIdx%shadowData.phrases.length+1}/{shadowData.phrases.length}</span>
                <button onClick={()=>setShadowIdx(i=>i+1)} style={{background:"rgba(255,255,255,0.07)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:7,padding:"4px 8px",color:"#94a3b8",cursor:"pointer"}}>›</button>
              </div>
            </div>
            <div style={{fontSize:"1.28rem",fontFamily:"'Fraunces',serif",fontWeight:700,color:"#fff",marginBottom:5,lineHeight:1.3}}>"{shadowPhrase.text}"</div>
            <div style={{fontSize:"0.73rem",color:LEVEL_COLOR[lvl],marginBottom:3,fontStyle:"italic"}}>{shadowPhrase.ipa}</div>
            <div style={{fontSize:"0.71rem",color:"#64748b",marginBottom:12}}>🇫🇷 {shadowPhrase.fr}</div>
            <button onClick={()=>speakText(shadowPhrase.text,apiKey,0.78)} style={{background:`${LEVEL_COLOR[lvl]}22`,border:`1px solid ${LEVEL_COLOR[lvl]}55`,color:LEVEL_COLOR[lvl],borderRadius:10,padding:"8px 16px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.78rem",fontWeight:600}}>
              {t.shadowListen}
            </button>
          </div>
          <div style={{...card,background:"rgba(251,191,36,0.06)",borderLeft:`3px solid ${gold}`}}>
            <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:gold,marginBottom:6}}>🔁 {lang==="en"?"How to Shadow":"Méthode Shadowing"}</div>
            <div style={{fontSize:"0.8rem",color:"#cbd5e1",lineHeight:1.7}}>
              {lang==="en"
                ?"① Click 🔊 to hear the phrase  ② Listen carefully to rhythm & intonation  ③ Repeat immediately, copying the exact sound  ④ Repeat 3–5 times until natural"
                :"① Clique sur 🔊  ② Écoute le rythme et l'intonation  ③ Répète immédiatement  ④ Recommence 3 à 5 fois"}
            </div>
          </div>
        </div>}
      </div>}

      {/* SPEAKING */}
      {tab===3&&<SpeakingSection level={lvl} lang={lang}/>}

      {/* VOCAB */}
      {tab===4&&<div style={{display:"flex",flexDirection:"column",gap:12}}>
        <div style={{...card,borderTop:`3px solid ${accent}`}}>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}><LvlBadge level={lvl}/><span style={{fontSize:"0.58rem",letterSpacing:"0.22em",textTransform:"uppercase",color:accent}}>Expression of the Day</span></div>
          <div style={{fontSize:"1.38rem",fontFamily:"'Fraunces',serif",fontWeight:700,color:"#fff",marginBottom:5}}>"{idiomEx.expr}"</div>
          <div style={{fontSize:"0.69rem",color:gold,marginBottom:12}}>🇫🇷 {idiomEx.fr}</div>
          <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b",marginBottom:4}}>What it means</div>
          <div style={{fontSize:"0.83rem",color:"#cbd5e1",lineHeight:1.7,padding:"10px 12px",background:"rgba(255,255,255,0.04)",borderRadius:11,marginBottom:11}}>{idiomEx.meaning}</div>
          <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b",marginBottom:6}}>In context</div>
          {[idiomEx.ex1,idiomEx.ex2].map((ex,i)=>(
            <div key={i} style={{padding:"9px 12px",background:`${accent}11`,border:`1px solid ${accent}28`,borderRadius:10,fontSize:"0.82rem",color:"#e2e8f0",lineHeight:1.65,marginBottom:6}}>
              <span style={{color:accent,fontWeight:700,marginRight:5}}>{i+1}.</span>{ex}
            </div>
          ))}
          <button onClick={()=>speakText(idiomEx.expr,apiKey,0.82)} style={{marginTop:6,background:`${accent}18`,border:`1px solid ${accent}44`,color:accent,borderRadius:9,padding:"7px 15px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.76rem",fontWeight:600}}>🔊 {lang==="en"?"Hear it":"Écouter"}</button>
        </div>
        <div style={{...card,background:"rgba(251,191,36,0.06)",borderLeft:`3px solid ${gold}`}}>
          <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:gold,marginBottom:6}}>{t.practiceChallenge}</div>
          <div style={{fontSize:"0.82rem",color:"#cbd5e1",lineHeight:1.65}}>
            {lang==="en"?`Use "${idiomEx.expr}" in a sentence about your day. Say it out loud!`:`Utilise "${idiomEx.expr}" dans une phrase sur ta journée. Dis-la à voix haute !`}
          </div>
        </div>
      </div>}

      {/* WEEK */}
      {tab===5&&<div style={{display:"flex",flexDirection:"column",gap:12}}>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:11}}>
          <div style={{...card,textAlign:"center"}}><div style={{fontSize:"2rem",fontFamily:"'Fraunces',serif",fontWeight:700,color:accent}}>{weekDone}</div><div style={{fontSize:"0.65rem",color:"#64748b",marginTop:3}}>{t.weeklyDone}</div></div>
          <div style={{...card,textAlign:"center"}}><div style={{fontSize:"2rem",fontFamily:"'Fraunces',serif",fontWeight:700,color:gold}}>{sessions}</div><div style={{fontSize:"0.65rem",color:"#64748b",marginTop:3}}>{t.weeklySessions}</div></div>
        </div>
        <div style={card}>
          <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:"#64748b",marginBottom:8}}>{lang==="en"?"This Week's Tasks":"Tâches de la semaine"}</div>
          {weekTasks.length===0?<div style={{color:"#475569",fontSize:"0.8rem"}}>{t.noTasks}</div>
            :weekTasks.map(task=>(
              <div key={task.id} style={{display:"flex",alignItems:"center",gap:7,padding:"7px 0",borderBottom:"1px solid rgba(255,255,255,0.05)"}}>
                <span style={{fontSize:"0.61rem",padding:"2px 7px",borderRadius:99,background:PRIORITY_BG[task.priority],color:PRIORITY_COLOR[task.priority],fontWeight:600,flexShrink:0}}>{task.priority}</span>
                <span style={{flex:1,fontSize:"0.79rem",color:task.done?"#475569":"#e2e8f0",textDecoration:task.done?"line-through":"none"}}>{task.text}</span>
                {task.done&&<span style={{color:accent}}>✓</span>}
              </div>
            ))
          }
        </div>
        <div style={card}>
          <div style={{fontSize:"0.6rem",letterSpacing:"0.18em",textTransform:"uppercase",color:gold,marginBottom:8}}>{t.weeklyGoals}</div>
          {goals&&!goalsDraft
            ?<div><div style={{fontSize:"0.82rem",color:"#cbd5e1",lineHeight:1.7,whiteSpace:"pre-wrap",marginBottom:8}}>{goals}</div>
              <button onClick={()=>setGoalsDraft(goals)} style={{background:"rgba(251,191,36,0.1)",border:"1px solid rgba(251,191,36,0.28)",color:gold,borderRadius:9,padding:"6px 14px",cursor:"pointer",fontFamily:"'Sora',sans-serif",fontSize:"0.73rem"}}>{t.weeklyEdit}</button>
            </div>
            :<div>
              <textarea value={goalsDraft} onChange={e=>setGoalsDraft(e.target.value)} placeholder={t.weeklyGoalsPlaceholder} rows={4}
                style={{width:"100%",background:"rgba(255,255,255,0.06)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:10,padding:"10px 11px",color:"#f1f5f9",fontSize:"0.81rem",fontFamily:"'Sora',sans-serif",outline:"none",resize:"vertical",boxSizing:"border-box",lineHeight:1.6}}/>
              <button onClick={()=>{setGoals(goalsDraft);setGoalsDraft("");}} style={{marginTop:8,background:gold,color:"#070512",border:"none",borderRadius:10,padding:"9px 17px",cursor:"pointer",fontWeight:700,fontFamily:"'Sora',sans-serif",fontSize:"0.81rem"}}>{t.weeklyGoalsSave}</button>
            </div>
          }
        </div>
        {isSunday()&&<div style={{...card,background:"rgba(99,102,241,0.1)",border:"1px solid rgba(129,140,248,0.26)",textAlign:"center"}}>
          <div style={{fontSize:"1.3rem",marginBottom:5}}>📅</div>
          <div style={{fontSize:"0.81rem",color:"#c7d2fe",lineHeight:1.65}}>{t.sundayMsg}</div>
        </div>}
      </div>}

      {/* COACH */}
      {tab===6&&<CoachDashboard lang={lang}/>}

      {/* SETTINGS */}
      {tab===7&&<SettingsPanel lang={lang}/>}
    </div>
  );
}
