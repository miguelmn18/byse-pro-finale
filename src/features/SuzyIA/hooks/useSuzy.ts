import { useCallback, useEffect, useState } from "react";
import { suzyService, type SuzyConversation, type SuzyMessage } from "../services/suzyService";

export function useSuzy() {
  const [conversations,setConversations] = useState<SuzyConversation[]>([]);
  const [messages,setMessages] = useState<SuzyMessage[]>([]);
  const [conversationId,setConversationId] = useState<string>();
  const [loading,setLoading] = useState(false);
  const [loadingHistory,setLoadingHistory] = useState(false);
  const [error,setError] = useState("");

  const refresh = useCallback(async () => {
    try { const data = await suzyService.conversations(); setConversations(data.conversations || []); }
    catch(e) { setError(e instanceof Error ? e.message : "Falha ao carregar histórico."); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const openConversation = useCallback(async (id:string) => {
    setLoadingHistory(true); setError("");
    try { const data = await suzyService.messages(id); setConversationId(id); setMessages(data.messages || []); }
    catch(e) { setError(e instanceof Error ? e.message : "Falha ao abrir conversa."); }
    finally { setLoadingHistory(false); }
  }, []);
  const newConversation = useCallback(() => { setConversationId(undefined); setMessages([]); setError(""); }, []);
  const send = useCallback(async (value:string) => {
    const content=value.trim();
    if (!content || loading) return;
    setLoading(true); setError("");
    const tempId=`local-${Date.now()}`;
    const optimistic:SuzyMessage={id:tempId,role:"user",content};
    setMessages(prev=>[...prev,optimistic]);
    try {
      const result=await suzyService.send(content,conversationId);
      setConversationId(result.conversationId);
      setMessages(prev=>[...prev.filter(m=>m.id!==tempId),optimistic,result.message]);
      await refresh();
    } catch(e) {
      setMessages(prev=>prev.filter(m=>m.id!==tempId));
      setError(e instanceof Error ? e.message : "Não foi possível enviar.");
    } finally { setLoading(false); }
  },[conversationId,loading,refresh]);
  const remove = useCallback(async(id:string)=>{
    try { await suzyService.remove(id); setConversations(prev=>prev.filter(c=>c.id!==id)); if(conversationId===id)newConversation(); }
    catch(e){setError(e instanceof Error?e.message:"Não foi possível excluir.");}
  },[conversationId,newConversation]);
  return {conversations,messages,conversationId,loading,loadingHistory,error,send,refresh,openConversation,newConversation,remove};
}
