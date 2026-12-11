import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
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
      text: 'Welcome to The Forts Riverside! Ask me about rates, zero corkage, rooms (from {roomFrom}/night), GCash/BDO deposit, karaoke hours, or events for 31–100+ guests.'
    }
  ]);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, isLoading, isOpen]);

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
        const { ok, data: proxyJson } = await api('/public/chat', {
          method: 'POST',
          body: {
            messages: updatedMessages.map((m) => ({ ...m, text: shown(m) })),
            ...(interactionId ? { previousInteractionId: interactionId } : {})
          }
        });
        if (ok && proxyJson.status === 'success' && proxyJson.reply) {
          setInteractionId(proxyJson.interactionId || null);
          await new Promise((r) => setTimeout(r, 200));
          setMessages((prev) => [...prev, { role: 'assistant', text: proxyJson.reply }]);
          setIsLoading(false);
          return;
        }
      } catch {
        // Fallback to built-in offline answers
      }

      setInteractionId(null);
      await new Promise((r) => setTimeout(r, 200));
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
    <div className="fixed bottom-5 right-5 z-50">
      {isOpen ? (
        <div
          id="concierge-drawer"
          className="w-[340px] sm:w-[370px] bg-[#FAF7F2] text-[#102E46] rounded-3xl overflow-hidden shadow-2xl border border-[#E6DDD0] flex flex-col animate-modal-pop origin-bottom-right"
        >
          <div className="px-5 py-4 bg-[#102E46] text-[#FAF7F2] flex items-center justify-between">
            <div>
              <div className="font-brand-serif text-lg leading-none">Riverside AI Concierge</div>
              <div className="font-mono text-[10px] text-[#C2A06B] mt-1">
                The Forts Riverside Assistant
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="w-7 h-7 rounded-full hover:bg-[#FAF7F2]/15 text-[#FAF7F2] flex items-center justify-center cursor-pointer"
              aria-label="Close Concierge"
            >
              ✕
            </button>
          </div>

          <div className="p-4 h-72 overflow-y-auto space-y-3 text-xs bg-[#FAF7F2]">
            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={`animate-step-enter ${
                  msg.role === 'user'
                    ? 'ml-auto max-w-[85%] p-3 rounded-2xl bg-[#102E46] text-[#FAF7F2] font-medium'
                    : 'max-w-[90%] p-3 rounded-2xl bg-white border border-[#E6DDD0] text-[#102E46] leading-relaxed whitespace-pre-line'
                }`}
              >
                {renderLinkedText(shown(msg), msg.role === 'user')}
              </div>
            ))}

            {isLoading && (
              <div className="max-w-[90%] p-3 rounded-2xl bg-white border border-[#E6DDD0] text-[#102E46]/60 italic">
                Typing a reply...
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <div className="px-4 pb-2 flex gap-1.5 overflow-x-auto no-scrollbar bg-[#FAF7F2]">
            {QUICK_CHAT_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendMessage(q)}
                className="shrink-0 px-2.5 py-1 rounded-full bg-[#F4EFE6] hover:bg-[#102E46] hover:text-[#FAF7F2] text-[11px] font-medium text-[#102E46] transition-colors cursor-pointer"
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
            className="p-3 border-t border-[#E6DDD0] flex gap-2 bg-white"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about your stay..."
              className="flex-1 bg-[#FAF7F2] border border-[#E6DDD0] rounded-full px-3.5 py-2 text-xs text-[#102E46] placeholder:text-[#102E46]/45 focus:outline-none focus:border-[#102E46]"
            />
            <button
              type="submit"
              disabled={!input.trim() || isLoading}
              className="px-3.5 py-2 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59] disabled:opacity-50 transition-colors cursor-pointer inline-flex items-center gap-1"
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
          className="bg-[#102E46] text-[#FAF7F2] border border-[#C2A06B]/40 px-4 py-3 rounded-full flex items-center gap-2.5 text-xs font-semibold hover:bg-[#153B59] transition-all shadow-2xl cursor-pointer"
        >
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#C2A06B] opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#C2A06B]" />
          </span>
          Ask AI Concierge
        </button>
      )}
    </div>
  );
}