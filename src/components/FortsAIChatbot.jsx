import { useEffect, useRef, useState } from 'react';
import { Loader2, MessageCircle, Send, X } from 'lucide-react';
import { QUICK_CHAT_QUESTIONS } from '../data/chatbotData.js';
import { api } from '../api/client.js';
import { getLocalFallbackAnswer } from '../utils/chatbotUtils.js';
import { fillPrices } from '../../functions/lib/priceText.js';

const URL_SPLIT_RE = /(https?:\/\/[^\s<>()]+?)(?=[.,;!?]?(?:\s|[<>()]|$))/g;

function renderLinkedText(text, isUser) {
  if (typeof text !== 'string') return text;
  return text.split(URL_SPLIT_RE).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className={`underline break-all font-semibold ${
          isUser ? 'text-[#FAF7F2]' : 'text-[#3C6E91] hover:text-[#102E46]'
        }`}
      >
        {part}
      </a>
    ) : (
      part
    )
  );
}

export default function FortsAIChatbot({ prices } = {}) {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [interactionId, setInteractionId] = useState(null);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'Welcome to The Forts Riverside. Ask about rates, zero corkage, rooms (from {roomFrom}/night), the 50% deposit, karaoke hours, or events for 31–100 guests.'
    }
  ]);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, isLoading, isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const shown = (m) => (m.role === 'assistant' ? fillPrices(m.text, prices) : m.text);

  const sendMessage = async (customQuestion = null) => {
    const textToSend = (customQuestion ?? input).trim();
    if (!textToSend || isLoading) return;

    const updatedMessages = [...messages, { role: 'user', text: textToSend }];
    setMessages(updatedMessages);
    if (!customQuestion) setInput('');
    setIsLoading(true);

    try {
      try {
        const { ok, data: proxyJson } = await api('/public/chat', { method: 'POST', timeoutMs: 20000, body: {
          messages: updatedMessages.map((m) => ({ ...m, text: shown(m) })),
          ...(interactionId ? { previousInteractionId: interactionId } : {})
        } });
        if (ok && proxyJson.status === 'success' && proxyJson.reply) {
          setInteractionId(proxyJson.interactionId || null);
          setMessages((prev) => [...prev, { role: 'assistant', text: proxyJson.reply }]);
          setIsLoading(false);
          return;
        }
      } catch {
        // Fallback to built-in offline answers
      }

      setInteractionId(null);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: getLocalFallbackAnswer(textToSend, prices) }
      ]);
    } catch {
      setInteractionId(null);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: getLocalFallbackAnswer(textToSend, prices) }
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed bottom-[calc(1.25rem+var(--forts-bottom-bar,0px))] right-5 z-50 print:hidden">
      {isOpen ? (
        <div
          id="concierge-drawer"
          role="dialog"
          aria-label="Resort Concierge"
          className="w-[340px] sm:w-[376px] forts-glass-panel text-[#102E46] rounded-3xl overflow-hidden flex flex-col animate-modal-pop origin-bottom-right"
        >
          <div className="px-5 py-4 forts-glass-dark border-0 border-b border-[#FAF7F2]/15 text-[#FAF7F2] flex items-center justify-between">
            <div>
              <div className="font-brand-serif text-lg leading-none">Resort Concierge</div>
              <div className="tabular-nums text-xs text-[#C2A06B] mt-1">
                Rates, rooms &amp; house guidelines
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="w-7 h-7 rounded-full hover:bg-[#F6F5F2]/15 text-[#FAF7F2] flex items-center justify-center cursor-pointer"
              aria-label="Close Concierge"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            role="log"
            aria-live="polite"
            aria-label="Concierge conversation"
            className="p-4 h-72 overflow-y-auto space-y-3 text-sm bg-[#F6F5F2]/80"
          >
            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={`animate-step-enter ${
                  msg.role === 'user'
                    ? 'ml-auto max-w-[85%] p-3 rounded-2xl bg-[#102E46] text-[#FAF7F2] font-medium'
                    : 'max-w-[90%] p-3 rounded-2xl bg-white border border-[#E3DFD7] text-[#102E46] leading-relaxed whitespace-pre-line'
                }`}
              >
                {renderLinkedText(shown(msg), msg.role === 'user')}
              </div>
            ))}

            {isLoading && (
              <div className="max-w-[90%] p-3 rounded-2xl bg-white border border-[#E3DFD7] text-[#102E46]/80 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#7A5E36]" />
                <span>Checking details…</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <div className="px-4 py-2 flex flex-wrap gap-1.5 bg-[#F6F5F2]/80">
            {QUICK_CHAT_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendMessage(q)}
                className="shrink-0 px-2.5 py-1 rounded-full bg-[#F1EFEA] border border-[#E3DFD7] hover:bg-[#102E46] hover:text-[#FAF7F2] hover:border-[#102E46] text-xs font-medium text-[#102E46] cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 border-t border-[#E3DFD7] flex gap-2 bg-white/90"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about your stay…"
              aria-label="Ask the concierge a question"
              className="flex-1 bg-[#F6F5F2] border border-[#E3DFD7] rounded-full px-3.5 py-2 text-xs text-[#102E46] placeholder:text-[#102E46]/80 focus:outline-none focus:border-[#102E46]"
            />
            <button
              type="submit"
              disabled={!input.trim() || isLoading}
              className="px-3.5 py-2 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59] disabled:opacity-45 cursor-pointer inline-flex items-center gap-1"
            >
              <span>Send</span>
              <Send className="w-3 h-3" />
            </button>
          </form>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="forts-glass-dark text-[#FAF7F2] px-4 py-3 rounded-full flex items-center gap-2 text-xs font-semibold hover:bg-[#153B59] cursor-pointer"
        >
          <MessageCircle className="w-4 h-4 text-[#C2A06B]" />
          <span>Ask Concierge</span>
        </button>
      )}
    </div>
  );
}
