import React,{useEffect,useState} from "react";
import {Bot,Sparkles,X} from "lucide-react";
import SuzyChatWindow from "./SuzyChatWindow";
import "../styles/suzy.css";
export default function SuzyFloatingButton(){
 const [open,setOpen]=useState(false); const [authenticated,setAuthenticated]=useState(false);
 useEffect(()=>{const check=()=>setAuthenticated(Boolean(localStorage.getItem("byse_token")));check();window.addEventListener("storage",check);window.addEventListener("byse-auth-changed",check);return()=>{window.removeEventListener("storage",check);window.removeEventListener("byse-auth-changed",check);};},[]);
 if(!authenticated)return null;
 return <>{open?<><SuzyChatWindow onClose={()=>setOpen(false)}/><button className="suzy-close-mobile" onClick={()=>setOpen(false)} aria-label="Fechar Suzy"><X/></button></>:<button className="suzy-fab" onClick={()=>setOpen(true)} aria-label="Abrir Suzy IA"><Sparkles size={15}/><Bot size={25}/><span>Suzy IA</span></button>}</>;
}
