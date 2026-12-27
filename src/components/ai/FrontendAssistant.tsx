import React, { useState, useEffect } from 'react';
import { Bot, X, Send, Sparkles } from 'lucide-react';
import { aiService } from '../../services/aiService';
import { useLanguage } from '../../context/LanguageContext';
import type { NavRoute } from '../layout/Sidebar';

export interface FrontendAssistantProps {
  currentRoute?: NavRoute;
}

export function FrontendAssistant({ currentRoute }: FrontendAssistantProps = {}) {
  const { language } = useLanguage();
  const isThai = language === 'th';
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([
    {
      role: 'assistant',
      content: isThai
        ? 'สวัสดีครับ! ผมคือ Gemini AI Assistant ประจำ PRODX-POS พร้อมช่วยเหลือคุณในการใช้งานระบบ, ค้นหาสินค้า, ตรวจสอบคำสั่งซื้อ หรือตอบข้อสงสัยต่างๆ ครับ มีอะไรให้ผมช่วยไหมครับ?'
        : 'Hello! I am the PRODX-POS Gemini AI Assistant. Ask me about products, orders, shift operations, or system workflows.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isOpen]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    const userMsg = input.trim();
    const priorHistory = messages;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: userMsg }]);
    setLoading(true);

    try {
      const reply = await aiService.askFrontendAssistant(userMsg, priorHistory);
      setMessages((prev) => [...prev, { role: 'assistant', content: reply }]);
    } catch (error) {
      const fallback = error instanceof Error && error.message
        ? error.message
        : 'ไม่สามารถติดต่อเซิร์ฟเวอร์ AI ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';
      setMessages((prev) => [...prev, { role: 'assistant', content: fallback }]);
    } finally {
      setLoading(false);
    }
  };

  const isPosRoute = currentRoute === 'pos';
  // On mobile portrait POS (< sm), AI Assistant is already accessible inside PosMobileSwipeDrawer,
  // so hiding the floating FAB avoids covering bottom-left product cards (WCAG 2.4.11 Focus Not Obscured).
  const positionClass = isPosRoute
    ? 'hidden sm:block bottom-[calc(8.75rem+env(safe-area-inset-bottom,0px))] left-3 right-auto tablet-landscape:bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:bottom-10 lg:left-[var(--desktop-sidebar-fab-left,248px)] [@media(max-height:460px)]:hidden transition-[left] duration-200 motion-reduce:transition-none'
    : 'bottom-[calc(6.25rem+env(safe-area-inset-bottom,0px))] right-3 lg:bottom-10 lg:right-4 [@media(max-height:460px)]:bottom-3';

  return (
    <div className={`fixed z-40 ${positionClass}`}>
      {!isOpen ? (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label={isThai ? 'เปิด Gemini AI Assistant' : 'Open Gemini AI Assistant'}
          className="flex items-center justify-center gap-2 bg-primary hover:bg-primary-dark text-primary-foreground min-h-[44px] min-w-[44px] px-2.5 xl:px-3.5 py-2 rounded-full shadow-lg border border-border/40 transition-transform hover:scale-105 active:scale-95 cursor-pointer"
          title={isThai ? 'เปิด Gemini AI Assistant' : 'Open Gemini AI Assistant'}
        >
          <Sparkles className="w-4 h-4 text-cta shrink-0" aria-hidden="true" />
          <span className="hidden xl:inline font-bold text-xs whitespace-nowrap">AI Assistant</span>
        </button>
      ) : (
        <div
          role="dialog"
          aria-label="Gemini Front-End AI Assistant"
          className="w-[min(24rem,calc(100vw-1.5rem))] bg-card text-text rounded-2xl shadow-2xl border border-border border-crisp flex flex-col overflow-hidden max-h-[min(540px,calc(100dvh-9rem))]"
        >
          {/* Header */}
          <div className="bg-primary px-4 py-3 text-primary-foreground flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="w-5 h-5 text-cta shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h3 className="font-semibold text-sm truncate">Gemini Front-End AI</h3>
                <p className="text-xs opacity-80 truncate">
                  {isThai ? 'Online 24/7 พร้อมช่วยเหลือคุณ' : 'Online 24/7 ready to assist'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label={isThai ? 'ปิดหน้าต่าง AI Assistant' : 'Close AI Assistant'}
              className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center hover:bg-primary-dark rounded-lg text-primary-foreground transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-background min-h-[240px] max-h-[360px]">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4 text-primary" aria-hidden="true" />
                  </div>
                )}
                <div
                  className={`max-w-[78%] px-3 py-2 rounded-xl text-xs sm:text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-primary text-primary-foreground rounded-br-none'
                      : 'bg-card text-text border border-border shadow-sm rounded-bl-none'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {loading && (
              <div role="status" className="flex gap-2 items-center text-text/60 text-xs italic">
                <Sparkles className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none text-primary" aria-hidden="true" />
                {isThai ? 'กำลังประมวลผลคำตอบ...' : 'Thinking...'}
              </div>
            )}
          </div>

          {/* Input Form */}
          <form onSubmit={handleSend} className="p-3 bg-card border-t border-border border-crisp flex gap-2">
            <input
              id="frontend-assistant-input"
              name="assistantPrompt"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                  e.preventDefault();
                }
              }}
              aria-label={isThai ? 'พิมพ์คำถามหรือขอความช่วยเหลือ' : 'Type a question or request'}
              placeholder={isThai ? 'พิมพ์คำถามหรือขอความช่วยเหลือ...' : 'Ask a question...'}
              className="flex-1 min-h-[44px] px-3 py-2 text-base sm:text-sm bg-background text-text rounded-xl border border-border focus:border-primary focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label={isThai ? 'ส่งข้อความถึง AI Assistant' : 'Send message to AI Assistant'}
              className="bg-primary hover:bg-primary-dark disabled:opacity-50 text-primary-foreground min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
