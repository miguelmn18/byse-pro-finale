import React, { FormEvent, useEffect, useRef, useState } from "react";
import { Bot, ChevronDown, History, Plus, Send, Trash2, X } from "lucide-react";
import { useSuzy } from "../hooks/useSuzy";
import SuzyMessage from "./SuzyMessage";

export default function SuzyChatWindow({onClose}:{onClose:()=>void}) {
  const {conversations,messages,loading,loadingHistory,error,send,openConversation,newConversation,remove}=useSuzy();
  const [value,setValue]=useState(""); const [history,setHistory]=useState(false);
  const bottom=useRef<HTMLDivElement>(null);
  useEffect(()=>bottom.current?.scrollIntoView({behavior:"smooth"}),[messages,loading]);
  const submit=(e:FormEvent)=>{e.preventDefault();const v=value.trim();if(!v||loading)return;setValue("");void send(v);};
  return <section className="suzy-chat" role="dialog" aria-label="Suzy IA">
    <header className="suzy-head">
      <div className="suzy-brand"><span className="suzy-brand-icon"><Bot size={22}/></span><div><b>Suzy IA</b><small>Assistente do BYSE PRO</small></div></div>
      <div className="suzy-head-actions">
        <button title="Nova conversa" onClick={()=>{newConversation();setHistory(false);}}><Plus size={18}/></button>
        <button title="Histórico" onClick={()=>setHistory(v=>!v)}><History size={18}/></button>
        <button title="Fechar" onClick={onClose}><X size={19}/></button>
      </div>
    </header>
    {history&&<aside className="suzy-history"><strong>Conversas recentes</strong>
      {conversations.length===0?<p>Nenhuma conversa salva.</p>:conversations.map(c=><div className="suzy-history-row" key={c.id}>
        <button className="suzy-history-name" onClick={()=>{void openConversation(c.id);setHistory(false);}}>{c.title}</button>
        <button title="Excluir conversa" onClick={()=>void remove(c.id)}><Trash2 size={14}/></button>
      </div>)}
    </aside>}
    <main className="suzy-body">
      {loadingHistory?<p className="suzy-muted">Carregando...</p>:messages.length===0?<div className="suzy-welcome">
        <div className="suzy-welcome-mark">✦</div><h2>Olá! Como posso ajudar?</h2>
        <p>Posso orientar você na gestão da sua loja. À medida que conectarmos as ferramentas, também poderei consultar os dados autorizados do seu BYSE PRO.</p>
        {["Como você pode me ajudar na gestão da loja?","Quais indicadores devo acompanhar nas vendas?","Como organizar melhor meu estoque?"].map(q=><button key={q} onClick={()=>void send(q)}>{q}</button>)}
      </div>:messages.map(m=><SuzyMessage key={m.id} message={m}/>)}
      {loading&&<div className="suzy-thinking"><i/><i/><i/> Suzy está pensando…</div>}
      {error&&<div className="suzy-error">{error}</div>}<div ref={bottom}/>
    </main>
    <form className="suzy-compose" onSubmit={submit}>
      <textarea value={value} onChange={e=>setValue(e.target.value)} rows={1} maxLength={12000} placeholder="Escreva para a Suzy..." onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
      <button disabled={!value.trim()||loading} aria-label="Enviar"><Send size={18}/></button>
    </form>
    <footer className="suzy-disclaimer">Confira informações importantes antes de tomar decisões.</footer>
  </section>;
}
