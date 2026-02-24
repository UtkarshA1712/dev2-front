'use client';

import React, { useState, useRef, useEffect, useMemo, memo } from 'react';
import {
  ArrowRight, Terminal, Cpu, Zap, Code, Globe, Loader2, Command,
  ChevronDown, FileText, Mic, MicOff, Download, Activity, Headphones,
  CheckCircle2, ListTodo, Circle, Check, Play, Database, Shield, Layout,
  Layers, Sparkles, PenTool, X, Maximize2, AlertCircle, RefreshCw, FolderArchive, ExternalLink,
  FileDown
} from 'lucide-react';
import { Message } from '../types';
import { streamChatResponse, streamAgentResponse } from '../services/service';
import ReactMarkdown from 'react-markdown';
import Mermaid from './Mermaid';
import { LiveServerMessage } from '@google/genai';
import TopBar from './TopBar';
import jsPDF from 'jspdf';

interface ChatInterfaceProps {
  messages: Message[];
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
}

type AppMode = 'standard' | 'requirements' | 'live';

interface ExtendedMessage extends Message {
  interaction?: {
    id: string;
    type: 'choice';
    question: string;
    options: string[];
    selectedOption?: string;
  };
}

// Requirements Data is now Title -> Full Content
type RequirementsData = Record<string, string>;

// Standard IEEE 830 Order
const SRS_ORDER = [
  "1. Introduction",
  "2. Overall Description",
  "3. System Features",
  "4. External Interface Requirements",
  "5. Other Nonfunctional Requirements",
  "Appendix B: Analysis Models"
];

interface LiveTranscription {
  id: string;
  role: 'user' | 'model';
  text: string;
  isFinal: boolean;
}

// ── Audio Utilities ────────────────────────────────────────────────────────────

function floatTo16BitPCM(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    output[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return output;
}

function downsampleBuffer(buffer: Float32Array, sourceRate: number, targetRate: number): Int16Array {
  if (targetRate === sourceRate) return floatTo16BitPCM(buffer);
  if (targetRate > sourceRate) return floatTo16BitPCM(buffer);

  const ratio = sourceRate / targetRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Int16Array(newLength);
  
  let offsetResult = 0;
  let offsetBuffer = 0;
  
  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0, count = 0;
    
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    
    const s = Math.max(-1, Math.min(1, count > 0 ? accum / count : 0));
    result[offsetResult] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

// ── Memoized Components ────────────────────────────────────────────────────────

const MarkdownRenderer = memo(({ content, role }: { content: string; role: string }) => {
  const components = useMemo(() => ({
    code({ node, className, children, ...props }: any) {
      const match = /language-(\w+)/.exec(className || '');
      if (match?.[1] === 'mermaid') {
        return <Mermaid chart={String(children).replace(/\n$/, '')} />;
      }
      const isInline = !match && !String(children).includes('\n');
      return isInline ? (
        <code className={`font-mono px-1.5 py-0.5 rounded text-xs ${role === 'user' ? 'bg-white/10' : 'bg-gray-100'}`} {...props}>{children}</code>
      ) : (
        <div className="border border-white/10 rounded-lg my-4 bg-black/30 overflow-hidden backdrop-blur-sm">
          <div className="flex items-center px-3 py-2 border-b border-white/5 bg-white/5">
            <span className="text-[10px] font-mono text-gray-400 uppercase tracking-wider">{match?.[1] || 'code'}</span>
          </div>
          <pre className="p-4 overflow-x-auto text-xs font-mono leading-relaxed">
            <code className={className} {...props}>{children}</code>
          </pre>
        </div>
      );
    },
  }), [role]);
  return <ReactMarkdown components={components}>{content}</ReactMarkdown>;
}, (prev, next) => prev.content === next.content);
MarkdownRenderer.displayName = 'MarkdownRenderer';

const InteractionCard = memo(({ msg, onResponse }: { msg: ExtendedMessage; onResponse: (val: string) => void }) => {
  const initial = msg.interaction?.selectedOption || null;
  const options = msg.interaction?.options || [];
  const isInitialOther = initial && !options.includes(initial);
  const [selected, setSelected] = useState<string | null>(isInitialOther ? 'OTHER_CUSTOM' : initial);
  const [customInput, setCustomInput] = useState(isInitialOther && initial ? initial : '');
  const [isOtherExpanded, setIsOtherExpanded] = useState(!!isInitialOther);
  const isAnswered = !!msg.interaction?.selectedOption;

  const handleSubmit = () => {
    if (selected === 'OTHER_CUSTOM' && customInput.trim()) onResponse(customInput.trim());
    else if (selected) onResponse(selected);
  };

  return (
    <div className="mt-2 w-full max-w-md animate-enter">
      <div className="bg-white rounded-2xl border border-gray-200 shadow-xl shadow-blue-900/5 overflow-hidden">
        <div className="px-6 py-4 bg-gradient-to-r from-blue-50 to-white border-b border-blue-50/50">
          <div className="flex items-center gap-2 mb-1">
            <Sparkles className="w-3.5 h-3.5 text-blue-500" />
            <span className="text-[10px] font-mono font-medium text-blue-600 uppercase tracking-wider">Agent Inquiry</span>
          </div>
          <h3 className="text-sm font-semibold text-gray-900 font-display">{msg.interaction?.question}</h3>
        </div>
        <div className="p-4 space-y-2">
          {options.map((opt) => (
            <label key={opt} className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition-all ${selected === opt ? 'bg-blue-50 border-blue-500 shadow-inner' : 'bg-white border-gray-100 hover:border-blue-200 hover:bg-gray-50'} ${isAnswered ? 'pointer-events-none opacity-80' : ''}`}>
              <div className="flex items-center gap-3">
                <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${selected === opt ? 'border-blue-500 bg-blue-500' : 'border-gray-300'}`}>
                  {selected === opt && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                </div>
                <span className={`text-sm font-medium ${selected === opt ? 'text-blue-900' : 'text-gray-700'}`}>{opt}</span>
              </div>
              {selected === opt && <Check className="w-4 h-4 text-blue-500" />}
              <input type="radio" className="hidden" checked={selected === opt} onChange={() => { setSelected(opt); setIsOtherExpanded(false); }} disabled={isAnswered} />
            </label>
          ))}
          <div className={`border rounded-xl overflow-hidden transition-all ${isOtherExpanded ? 'bg-blue-50/50 border-blue-200' : 'bg-white border-gray-100 hover:border-gray-300'}`}>
            <label className={`flex items-center justify-between p-3 cursor-pointer ${isAnswered ? 'pointer-events-none' : ''}`} onClick={() => { if (!isAnswered) { setSelected('OTHER_CUSTOM'); setIsOtherExpanded(true); } }}>
              <div className="flex items-center gap-3">
                <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${selected === 'OTHER_CUSTOM' ? 'border-blue-500 bg-blue-500' : 'border-gray-300'}`}>
                  {selected === 'OTHER_CUSTOM' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                </div>
                <span className={`text-sm font-medium ${selected === 'OTHER_CUSTOM' ? 'text-blue-900' : 'text-gray-700'}`}>Other / Manual Entry</span>
              </div>
            </label>
            {isOtherExpanded && (
              <div className="px-3 pb-3">
                <div className="relative">
                  <PenTool className="absolute left-3 top-3 w-4 h-4 text-gray-400" />
                  <input type="text" value={customInput} onChange={e => setCustomInput(e.target.value)} placeholder="Type your requirement..." className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-gray-200 rounded-lg focus:outline-none focus:border-blue-500 text-gray-800 placeholder-gray-400" disabled={isAnswered} autoFocus onKeyDown={e => { if (e.key === 'Enter' && customInput.trim()) handleSubmit(); }} />
                </div>
              </div>
            )}
          </div>
        </div>
        {!isAnswered && (
          <div className="px-4 pb-4 flex justify-end">
            <button onClick={handleSubmit} disabled={!selected || (selected === 'OTHER_CUSTOM' && !customInput.trim())} className="flex items-center gap-2 px-5 py-2.5 bg-black text-white rounded-xl text-xs font-semibold hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed transition-all active:scale-95">
              <span>Confirm Choice</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
InteractionCard.displayName = 'InteractionCard';

// ── Main Component ─────────────────────────────────────────────────────────────

const ChatInterface: React.FC<ChatInterfaceProps> = ({ messages, setMessages }) => {
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [currentMode, setCurrentMode] = useState<AppMode>('standard');
  const [showModeSelector, setShowModeSelector] = useState(false);
  
  // Refs for scrolling and session
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const liveTranscriptEndRef = useRef<HTMLDivElement>(null);
  
  // Requirements Agent State
  const [requirementsData, setRequirementsData] = useState<RequirementsData>({});
  const [isReqFinished, setIsReqFinished] = useState(false);
  const [agentStatus, setAgentStatus] = useState<string>('');
  const [pendingInteraction, setPendingInteraction] = useState<{ id: string, question: string, options: string[] } | null>(null);
  
  // Auto-Start Ref
  const hasAgentStartedRef = useRef(false);

  // Live Mode State
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  const [liveConnectionError, setLiveConnectionError] = useState<string | null>(null);
  const [audioVolume, setAudioVolume] = useState(0);
  const [liveHistory, setLiveHistory] = useState<LiveTranscription[]>([]);
  const [liveDiagramCode, setLiveDiagramCode] = useState<string | null>(null);
  const [systemSampleRate, setSystemSampleRate] = useState<number>(16000);
  
  // Live Audio Context Refs
  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  // Transcription accumulators (to handle streaming partials)
  const currentInputTranscription = useRef('');
  const currentOutputTranscription = useRef('');

  // ── Scroll Logic ──
  const scrollToBottom = () => {
    if (scrollContainerRef.current && messagesEndRef.current) {
        const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
        const isNearBottom = scrollHeight - scrollTop - clientHeight < 150;
        if (isNearBottom) {
            messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
        }
    }
  };
  useEffect(() => { scrollToBottom(); }, [messages.length, pendingInteraction]);
  useEffect(() => { liveTranscriptEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [liveHistory.length]);
  useEffect(() => () => disconnectLiveSession(), []);

  // ── Reset Logic on New Chat ──
  useEffect(() => {
    if (messages.length === 0) {
        setRequirementsData({});
        setIsReqFinished(false);
        setPendingInteraction(null);
        hasAgentStartedRef.current = false;
        // If we are in requirements mode, restart the prompt logic handled by the other useEffect
    }
  }, [messages.length]);

  // ── Auto-Open Windsurf Logic ──
  const [hasAutoOpened, setHasAutoOpened] = useState(false);
  const [isLaunched, setIsLaunched] = useState(false);
  const [launchMessage, setLaunchMessage] = useState('Open Windsurf');

  const handleOpenWindsurf = async () => {
    try {
        setLaunchMessage('Copying...');
        
        // 1. Copy prompt to clipboard (must happen before async fetch)
        try {
           const prompt = `I want you to build the project based on @requirements.md. Analyze it and start scaffolding.`;
           await navigator.clipboard.writeText(prompt);
           console.log("Prompt copied to clipboard");
           setLaunchMessage('Copied! Launching...');
        } catch (err) {
           console.warn("Clipboard write failed", err);
           setLaunchMessage('Launching...');
        }

        setAgentStatus('Launching IDE...');

        // 2. Call backend to open Windsurf
        const response = await fetch('http://localhost:8000/agent/save-local', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                requirements: requirementsData,
                projectName: 'project-specs'
            })
        });

        if (!response.ok) throw new Error('Save failed');
        const data = await response.json();
        
        // If opened locally via subprocess
        if (data.opened_locally) {
            setIsLaunched(true);
            setAgentStatus('Project Opened');
            setLaunchMessage('Opened');
            // Give user feedback about the clipboard
            setTimeout(() => alert("Windsurf Opened!\n\nThe instruction prompt has been copied to your clipboard.\n\n👉 Paste it into the Windsurf Chat to start generation."), 500);
        } 
        // Fallback to URL scheme
        else if (data.windsurf_url) {
            window.location.href = data.windsurf_url;
            setAgentStatus('');
            setLaunchMessage('Opened (URL)');
        }
    } catch (e) {
        console.error("Failed to open Windsurf", e);
        setAgentStatus('');
        setLaunchMessage('Open Failed');
        alert("Failed to open Windsurf automatically. Please use the button.");
    }
  };
  
  const handleDownloadPDF = () => {
      if (Object.keys(requirementsData).length === 0) {
          alert("No requirements gathered yet. Please complete the agent interview first.");
          return;
      }

      const doc = new jsPDF();
      let y = 10;
      doc.setFontSize(22);
      doc.setFont("helvetica", "bold");
      doc.text("Software Requirements Specification", 10, y);
      y += 10;
      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      doc.text(`Generated by BeeBot on ${new Date().toLocaleDateString()}`, 10, y);
      y += 20;
      
      const addSection = (title: string, content: string) => {
          if (y > 250) { doc.addPage(); y = 20; }
          
          doc.setFontSize(16);
          doc.setFont("helvetica", "bold");
          doc.text(title, 10, y);
          y += 10;
          
          doc.setFontSize(10);
          doc.setFont("helvetica", "normal");
          
          // Clean content for PDF
          const cleanContent = content.replace(/```mermaid[\s\S]*?```/g, "\n[Refer to Architecture Diagram]\n").replace(/[*#]/g, '');
          const lines = doc.splitTextToSize(cleanContent, 180);
          
          if (y + (lines.length * 5) > 280) {
              doc.addPage();
              y = 20;
          }
          
          doc.text(lines, 10, y);
          y += (lines.length * 5) + 10;
      };

      // Ensure sections are printed in order
      SRS_ORDER.forEach(title => {
          if (requirementsData[title]) {
              addSection(title, requirementsData[title]);
          }
      });
      
      // Print any extra sections not in standard order
      Object.entries(requirementsData).forEach(([title, content]) => {
          if (!SRS_ORDER.includes(title)) {
              addSection(title, content);
          }
      });
      
      doc.save('project-specs.pdf');
  };

  useEffect(() => {
      // We do NOT auto-launch via useEffect anymore to ensure clipboard access works via the button click.
  }, [isReqFinished]);

  // ── Auto-Start Agent Logic ──
  useEffect(() => {
    // Check if we entered requirements mode and haven't started yet
    if (currentMode === 'requirements' && messages.length === 0 && !hasAgentStartedRef.current) {
        hasAgentStartedRef.current = true;
        // Trigger the hidden start prompt
        // Use a slight delay to ensure UI is ready
        setTimeout(() => {
             runAgentTurn("START_SESSION", null, [], true);
        }, 100);
    }
    // Reset if we leave the mode
    if (currentMode !== 'requirements') {
        hasAgentStartedRef.current = false;
    }
  }, [currentMode, messages.length]);

  // ── Standard & Requirements Logic ──
  
  const handleSend = async () => {
    if (!inputValue.trim() || isTyping) return;
    const userMsg: Message = { id: Date.now().toString(), role: 'user', text: inputValue, timestamp: new Date() };
    setMessages((prev) => [...prev, userMsg]);
    setInputValue('');
    setIsTyping(true);

    if (currentMode === 'standard') {
       const modelMsgId = (Date.now() + 1).toString();
       setMessages((prev) => [...prev, { id: modelMsgId, role: 'model', text: '', timestamp: new Date(), isStreaming: true }]);
       const history = messages.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
       let fullText = "";
       await streamChatResponse(userMsg.text, history, (chunk) => {
           fullText += chunk;
           setMessages(prev => prev.map(msg => msg.id === modelMsgId ? { ...msg, text: fullText } : msg));
       });
       setMessages(prev => prev.map(msg => msg.id === modelMsgId ? { ...msg, isStreaming: false } : msg));
       setIsTyping(false);
    } else if (currentMode === 'requirements') {
       // Start agent turn, explicit history update to include the new userMsg
       await runAgentTurn(userMsg.text, null, [...messages]); 
    }
  };

  const handleInteractionResponse = async (selectedOption: string) => {
      if (!pendingInteraction) return;
      // Update the UI state of the choice message
      setMessages(prev => prev.map(msg => {
          if ((msg as ExtendedMessage).interaction?.id === pendingInteraction.id) {
              return { ...msg, interaction: { ...(msg as ExtendedMessage).interaction!, selectedOption } } as ExtendedMessage;
          }
          return msg;
      }));
      setPendingInteraction(null);
      setIsTyping(true);
      
      const toolResponseParts = [{ functionResponse: { name: "ask_choice_question", id: pendingInteraction.id, response: { result: selectedOption } } }];
      // Pass current messages as history. The last message in 'messages' is the model question.
      await runAgentTurn(null, toolResponseParts, [...messages]);
  };

  const runAgentTurn = async (
    inputText: string | null, 
    toolResponseParts: any[] | null = null,
    contextHistory: Message[] = [],
    isHidden: boolean = false
  ) => {
    const modelMsgId = (Date.now() + 1).toString();
    
    // Add a placeholder message for the model's reply
    const newModelMsg: Message = { 
        id: modelMsgId, 
        role: 'model', 
        text: '', 
        timestamp: new Date(), 
        isStreaming: true 
    };
    
    setMessages((prev) => [...prev, newModelMsg]);

    // Prepare history for API using contextHistory
    let history = contextHistory.map(m => {
        const parts: any[] = [];
        if (m.text) parts.push({ text: m.text });
        if (m.parts && m.parts.length > 0) {
            // Append any stored parts (like functionCalls)
            parts.push(...m.parts);
        }
        return { role: m.role === 'user' ? 'user' : 'model', parts };
    });
    
    // For hidden start prompts (like START_SESSION), we want to instruct the model but not show the user bubble.
    // However, the model needs to see it in history to make sense of it.
    // If it's a new turn initiated by code (inputText is set), we push it to the API history.

    let fullText = "";
    let accumulatedFunctionCalls: any[] = [];

    try {
        await streamAgentResponse({
            message: inputText,
            history: history,
            tool_responses: toolResponseParts
        }, async (chunk) => {
             if (chunk.text) {
                 fullText += chunk.text;
                 setMessages(prev => prev.map(msg => msg.id === modelMsgId ? { ...msg, text: fullText } : msg));
             }
             
             if (chunk.function_calls) {
                 accumulatedFunctionCalls.push(...chunk.function_calls);
             }
        });
        
        // Processing after stream ends for this turn
        if (accumulatedFunctionCalls.length > 0) {
            // Update the model message in state to include these calls so they are preserved in history
            const parts = accumulatedFunctionCalls.map(fc => ({ functionCall: fc }));
            setMessages(prev => prev.map(msg => msg.id === modelMsgId ? { ...msg, parts: parts, isStreaming: false } : msg));
            
            // Update our local model message object for the recursion chain
            newModelMsg.parts = parts;
            newModelMsg.text = fullText; // might be empty

            const nextToolResponses = [];
            let hasInteraction = false;
            
            for (const call of accumulatedFunctionCalls) {
                 setAgentStatus(`Processing ${call.name}...`);
                 console.log("Processing Tool Call:", call.name, call.args);

                 if (call.name === 'ask_choice_question') {
                     hasInteraction = true;
                     const opts = Array.isArray(call.args.options) ? call.args.options : [];
                     const interactionData = { id: call.id, type: 'choice' as const, question: call.args.question, options: opts };
                     setPendingInteraction(interactionData);
                     
                     // Update message to include interaction UI
                     setMessages(prev => prev.map(msg => msg.id === modelMsgId ? { ...msg, interaction: interactionData } : msg));
                     setAgentStatus("Waiting for input...");
                     setIsTyping(false); 
                     return;
                 }
                 
                 let functionResponse = {};
                 if (call.name === 'save_section') {
                     // Defensive parsing for args (sometimes they come as strings)
                     let title = "Unknown", content = "";
                     if (typeof call.args === 'string') {
                         try {
                             const parsed = JSON.parse(call.args);
                             title = parsed.title;
                             content = parsed.content;
                         } catch (e) {
                             console.error("Failed to parse tool args string", e);
                         }
                     } else {
                         title = call.args.title;
                         content = call.args.content;
                     }

                     console.log("Saving Section State:", title); 
                     setRequirementsData(prev => {
                         const newData = { ...prev, [title]: content };
                         console.log("Updated Data:", newData);
                         return newData;
                     });

                     // Add a small visual system message indicating save
                     const sysMsgId = 'sys-' + Date.now();
                     setMessages(prev => [...prev, {
                         id: sysMsgId,
                         role: 'model',
                         text: `*System: Section "${title}" saved successfully.*`,
                         timestamp: new Date()
                     }]);

                     functionResponse = { result: "Section Saved. Proceed to next section." };
                     setAgentStatus(`Saved: ${title}`);
                 } else if (call.name === 'finalize_requirements') {
                     setIsReqFinished(true); 
                     functionResponse = { result: "Project Ready" }; 
                     setAgentStatus("Finalizing...");
                 } else {
                     functionResponse = { result: "OK" };
                 }
                 
                 nextToolResponses.push({ functionResponse: { name: call.name, id: call.id, response: functionResponse } });
            }
            
            setAgentStatus('');
            if (!hasInteraction && nextToolResponses.length > 0) {
                 // Remove the empty loading bubble if it was just an invisible tool call
                 if (!fullText.trim()) {
                    setMessages(prev => prev.filter(msg => msg.id !== modelMsgId));
                 }
                 
                 // Recursively call with tool responses
                 let nextHistory = [...contextHistory];
                 if (inputText) {
                     // We need to add the transient user message to history if it wasn't there
                     // For hidden START_SESSION, we might want to suppress it in UI but keep in API history
                     const userMsg: Message = { id: 'temp-user', role: 'user', text: inputText, timestamp: new Date() };
                     nextHistory.push(userMsg);
                 }
                 nextHistory.push(newModelMsg);

                 await runAgentTurn(null, nextToolResponses, nextHistory);
            }
        } else {
             // Just text response
             setMessages(prev => prev.map(msg => msg.id === modelMsgId ? { ...msg, isStreaming: false } : msg));
             setIsTyping(false);
        }
    } catch (e: any) {
        console.error("Agent Error", e);
        setMessages(prev => [...prev, { id: Date.now().toString(), role: 'model', text: "**Error**: Connection failed.", timestamp: new Date() }]);
        setIsTyping(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  };

  const handleDownloadProject = async () => {
    try {
        const response = await fetch('http://localhost:8000/agent/generate-project', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                requirements: requirementsData,
                projectName: 'project-specs'
            })
        });

        if (!response.ok) throw new Error('Download failed');

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'project-specs.zip';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
    } catch (e) {
        console.error("Export Error", e);
        alert("Failed to generate project ZIP.");
    }
  };

  // ── Live API (WebSocket) ───────────────────────────────────────────────────────

  const connectLiveSession = async () => {
    if (isLiveConnected) return;
    setLiveConnectionError(null);

    try {
      // 1. Setup Audio Output Context
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({sampleRate: 24000});
      await audioContextRef.current.resume();

      // 2. Setup Audio Input
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: { 
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        } 
      });
      
      const inputContext = new (window.AudioContext || (window as any).webkitAudioContext)();
      const sysRate = inputContext.sampleRate;
      setSystemSampleRate(sysRate);

      nextStartTimeRef.current = 0;
      activeSourcesRef.current.clear();
      
      sourceNodeRef.current = inputContext.createMediaStreamSource(stream);
      processorRef.current = inputContext.createScriptProcessor(4096, 1, 1);
      
      const analyzer = inputContext.createAnalyser();
      analyzer.fftSize = 256;
      sourceNodeRef.current.connect(analyzer);
      const dataArray = new Uint8Array(analyzer.frequencyBinCount);
      
      const updateVolume = () => {
          if (!wsRef.current) return;
          analyzer.getByteFrequencyData(dataArray);
          let sum = 0;
          for(let i = 0; i < dataArray.length; i++) sum += dataArray[i];
          setAudioVolume(sum / dataArray.length);
          requestAnimationFrame(updateVolume);
      };

      // Connect to our local server proxy on port 9000
      const ws = new WebSocket('ws://localhost:9000');
      wsRef.current = ws;

      ws.onopen = () => {
        setIsLiveConnected(true);
        setLiveConnectionError(null);
        setLiveHistory([]);
        setLiveDiagramCode(null);
        requestAnimationFrame(updateVolume);
        
        // Start audio processing loop
        if (processorRef.current && sourceNodeRef.current) {
            processorRef.current.onaudioprocess = (e) => {
                const inputData = e.inputBuffer.getChannelData(0);
                
                // Downsample to 16kHz
                const pcm16 = downsampleBuffer(inputData, sysRate, 16000);
                const base64Data = arrayBufferToBase64(pcm16.buffer as ArrayBuffer);
                
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({
                        type: 'audio',
                        data: base64Data
                    }));
                }
            };
            sourceNodeRef.current.connect(processorRef.current);
            processorRef.current.connect(inputContext.destination);
        }
      };

      ws.onmessage = async (event) => {
        try {
            const msg = JSON.parse(event.data);
            
            if (msg.type === 'message') {
                const message = msg.data as LiveServerMessage;
                
                // Text Transcription
                if (message.serverContent?.outputTranscription) {
                    const text = message.serverContent.outputTranscription.text;
                    currentOutputTranscription.current += text;
                    setLiveHistory(prev => {
                        const last = prev[prev.length - 1];
                        if (last?.role === 'model' && !last.isFinal) return [...prev.slice(0, -1), { ...last, text: currentOutputTranscription.current }];
                        return [...prev, { id: 'm-' + Date.now(), role: 'model', text: currentOutputTranscription.current, isFinal: false }];
                    });
                } else if (message.serverContent?.inputTranscription) {
                    const text = message.serverContent.inputTranscription.text;
                    currentInputTranscription.current += text;
                    setLiveHistory(prev => {
                        const last = prev[prev.length - 1];
                        if (last?.role === 'user' && !last.isFinal) return [...prev.slice(0, -1), { ...last, text: currentInputTranscription.current }];
                        return [...prev, { id: 'u-' + Date.now(), role: 'user', text: currentInputTranscription.current, isFinal: false }];
                    });
                }

                if (message.serverContent?.turnComplete) {
                    setLiveHistory(prev => prev.map(item => ({ ...item, isFinal: true })));
                    currentInputTranscription.current = '';
                    currentOutputTranscription.current = '';
                }

                if (message.toolCall?.functionCalls?.length) {
                  for (const call of message.toolCall.functionCalls) {
                    if (call.name === 'render_diagram' && call.args) {
                      const code = call.args.mermaid_code as string;
                            setLiveDiagramCode(code); 
                            
                            if (ws.readyState === WebSocket.OPEN) {
                                ws.send(JSON.stringify({
                                    type: 'tool_response',
                                    functionResponses: {
                                        name: call.name,
                                        id: call.id,
                                        response: { result: "Diagram rendered successfully." }
                                    }
                                }));
                            }
                        }
                    }
                }
        
                if (message.serverContent?.interrupted) {
                    activeSourcesRef.current.forEach(source => { try { source.stop(); } catch (e) {} });
                    activeSourcesRef.current.clear();
                    nextStartTimeRef.current = 0;
                }

                // Audio Output
                const base64Audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
                if (base64Audio && audioContextRef.current) {
                    const buffer = base64ToArrayBuffer(base64Audio);
                    const decodedBuffer = await decodeAudioData(new Uint8Array(buffer), audioContextRef.current, 24000, 1);
                    
                    const source = audioContextRef.current.createBufferSource();
                    source.buffer = decodedBuffer;
                    source.connect(audioContextRef.current.destination);
                    
                    const currentTime = audioContextRef.current.currentTime;
                    if (nextStartTimeRef.current < currentTime) nextStartTimeRef.current = currentTime;
                    
                    source.start(nextStartTimeRef.current);
                    nextStartTimeRef.current += decodedBuffer.duration;
                    activeSourcesRef.current.add(source);
                    source.onended = () => activeSourcesRef.current.delete(source);
                }
            } else if (msg.type === 'error') {
                console.error("Server Error:", msg.error);
                setLiveConnectionError(msg.error);
                disconnectLiveSession();
            }
        } catch (e) {
            console.error("Failed to parse websocket message", e);
        }
      };

      ws.onclose = () => {
         setIsLiveConnected(false);
         // If clean close, no error, otherwise connection dropped
      };
      
      ws.onerror = (e) => {
          console.error("WebSocket Connection Error", e);
          setIsLiveConnected(false);
          setLiveConnectionError("Could not connect to Audio Server (ws://localhost:9000). Ensure 'npm run server' is running.");
      };
      
    } catch (err: any) { 
        console.error(err); 
        setIsLiveConnected(false); 
        setLiveConnectionError(err.message || "Failed to initialize audio.");
    }
  };

  const disconnectLiveSession = () => {
      if (wsRef.current) { 
        wsRef.current.close();
        wsRef.current = null; 
      }
      if (sourceNodeRef.current) { sourceNodeRef.current.disconnect(); sourceNodeRef.current = null; }
      if (processorRef.current) { processorRef.current.disconnect(); processorRef.current = null; }
      if (audioContextRef.current) { audioContextRef.current.close(); audioContextRef.current = null; }
      setIsLiveConnected(false);
      setLiveDiagramCode(null);
      nextStartTimeRef.current = 0;
      activeSourcesRef.current.clear();
  };

  const toggleLiveSession = () => isLiveConnected ? disconnectLiveSession() : connectLiveSession();

  return (
    <div className="flex-1 flex flex-col h-full relative overflow-hidden bg-white bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:20px_20px]">
      <TopBar onNewChat={() => { setMessages([]); hasAgentStartedRef.current = false; }} />
      
      {/* Mode Selector Overlay */}
      <div className="absolute top-0 left-0 right-0 h-14 border-b border-gray-100 flex items-center justify-between px-6 bg-white/80 backdrop-blur-md z-20 pointer-events-none">
        <div className="flex items-center gap-4 pointer-events-auto">
             <div className="relative z-30">
                <button onClick={() => setShowModeSelector(!showModeSelector)} className="flex items-center gap-2 px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-lg border border-gray-200 transition-all shadow-sm">
                    <span className={`w-2 h-2 rounded-full ${currentMode === 'live' ? 'bg-rose-500 animate-pulse' : currentMode === 'requirements' ? 'bg-blue-600' : 'bg-emerald-500'}`}></span>
                    <span className="text-xs font-semibold text-gray-700 uppercase tracking-wide font-display">
                        {currentMode === 'standard' ? 'MONKS Standard' : currentMode === 'requirements' ? 'Requirements Agent' : 'Live Voice Mode'}
                    </span>
                    <ChevronDown className={`w-3 h-3 text-gray-400 ml-1 transition-transform ${showModeSelector ? 'rotate-180' : ''}`} />
                </button>
                {showModeSelector && (
                    <div className="absolute top-full left-0 mt-2 w-56 bg-white border border-gray-200 rounded-xl shadow-xl overflow-hidden animate-enter">
                        <div className="p-1">
                            <button onClick={() => { setCurrentMode('standard'); setShowModeSelector(false); }} className={`flex items-center gap-3 w-full p-2 rounded-lg text-left text-xs font-medium ${currentMode === 'standard' ? 'bg-gray-100' : 'hover:bg-gray-50'}`}>
                                <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600"><Terminal className="w-4 h-4" /></div>
                                <div><div className="text-black font-display">Standard Chat</div><div className="text-[10px] text-gray-500">General purpose</div></div>
                            </button>
                            <button onClick={() => { setCurrentMode('requirements'); setShowModeSelector(false); }} className={`flex items-center gap-3 w-full p-2 rounded-lg text-left text-xs font-medium ${currentMode === 'requirements' ? 'bg-gray-100' : 'hover:bg-gray-50'}`}>
                                <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600"><FileText className="w-4 h-4" /></div>
                                <div><div className="text-black font-display">Requirements Agent</div><div className="text-[10px] text-gray-500">Auto-builder</div></div>
                            </button>
                            <button onClick={() => { setCurrentMode('live'); setShowModeSelector(false); }} className={`flex items-center gap-3 w-full p-2 rounded-lg text-left text-xs font-medium ${currentMode === 'live' ? 'bg-gray-100' : 'hover:bg-gray-50'}`}>
                                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600"><Mic className="w-4 h-4" /></div>
                                <div><div className="text-black font-display">Live Conversation</div><div className="text-[10px] text-gray-500">Real-time voice</div></div>
                            </button>
                        </div>
                    </div>
                )}
             </div>
            <span className="h-4 w-px bg-gray-200"></span>
            <div className="flex items-center gap-2">
                <div className={`w-1.5 h-1.5 rounded-full ${isLiveConnected ? 'bg-rose-500 animate-pulse' : 'bg-green-500'}`}></div>
                <span className="text-[10px] font-mono text-gray-400 tracking-widest uppercase">{isLiveConnected ? 'Audio Stream Active' : 'System Online'}</span>
                {isLiveConnected && audioVolume > 5 && (
                    <div className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping"></div>
                )}
            </div>
        </div>
        <div className="flex items-center gap-4 text-[10px] font-mono text-gray-400 pointer-events-auto">
             {currentMode === 'requirements' && (
                <div className="flex items-center gap-2 px-2 py-1 bg-blue-50 rounded-md border border-blue-100 text-blue-600 animate-enter">
                    <Database className="w-3 h-3" />
                    <span>{Object.keys(requirementsData).length} Sections</span>
                </div>
             )}
            <span className="hidden sm:inline">V 2.5.0</span>
        </div>
      </div>

      <div className="flex h-full pt-14">
        <div className="flex-1 flex flex-col relative">
          
         
          {currentMode === 'live' ? (
              <div className="flex-1 flex h-full relative overflow-hidden transition-all duration-700 ease-[cubic-bezier(0.25,1,0.5,1)]">
                  
                
                  <div className={`flex flex-col items-center justify-center relative transition-all duration-700 ease-[cubic-bezier(0.25,1,0.5,1)] ${liveDiagramCode ? 'w-1/2 border-r border-gray-100 bg-white' : 'w-full'}`}>
                    <div className="z-10 flex flex-col items-center gap-8 w-full max-w-xl px-6 transition-all duration-500">
                         
                          {liveDiagramCode && (
                              <button 
                                onClick={() => setLiveDiagramCode(null)}
                                className="absolute top-4 right-4 p-2 bg-gray-100 hover:bg-gray-200 rounded-full text-gray-500 transition-colors"
                              >
                                  <X className="w-4 h-4" />
                              </button>
                          )}

                          <div className={`relative rounded-full flex items-center justify-center transition-all duration-700 ${isLiveConnected ? 'bg-rose-50 shadow-[0_0_60px_rgba(244,63,94,0.2)]' : 'bg-gray-50'} ${liveDiagramCode ? 'w-32 h-32' : 'w-48 h-48'}`}>
                              {isLiveConnected && (
                                  <>
                                    <div className="absolute inset-0 rounded-full border border-rose-200 animate-[ping_2s_linear_infinite]"></div>
                                    <div className="absolute inset-0 rounded-full border border-rose-100 animate-[ping_2.5s_linear_infinite]"></div>
                                  </>
                              )}
                              <div 
                                className={`rounded-full flex items-center justify-center transition-all duration-200 ${isLiveConnected ? 'bg-gradient-to-br from-rose-500 to-orange-500 text-white shadow-xl scale-110' : 'bg-gray-200 text-gray-400'} ${liveDiagramCode ? 'w-20 h-20' : 'w-32 h-32'}`}
                                style={isLiveConnected ? { transform: `scale(${1 + (audioVolume / 255) * 0.5})` } : {}}
                              >
                                  {isLiveConnected ? <Activity className={`${liveDiagramCode ? 'w-8 h-8' : 'w-12 h-12'}`} /> : <Headphones className={`${liveDiagramCode ? 'w-8 h-8' : 'w-12 h-12'}`} />}
                              </div>
                          </div>

                          <div className="w-full h-40 overflow-y-auto no-scrollbar space-y-3 p-4 bg-white/40 backdrop-blur-sm rounded-2xl border border-gray-100/50 shadow-inner">
                            {liveHistory.map((item) => (
                                <div key={item.id} className={`flex flex-col gap-1 animate-enter ${item.role === 'user' ? 'items-end' : 'items-start'}`}>
                                    <span className="text-[9px] font-mono text-gray-400 uppercase tracking-tight">{item.role}</span>
                                    <div className={`px-3 py-2 rounded-xl text-sm max-w-[85%] font-sans ${item.role === 'user' ? 'bg-black text-white' : 'bg-white border border-gray-100 text-gray-800'} ${!item.isFinal ? 'opacity-70 italic' : ''}`}>
                                        {item.text}
                                    </div>
                                </div>
                            ))}
                            <div ref={liveTranscriptEndRef} />
                          </div>

                          <div className="text-center space-y-1">
                              <h2 className="text-xl font-bold tracking-tight font-display">{isLiveConnected ? 'MONKS Live' : 'Voice Mode'}</h2>
                              <p className="text-xs text-gray-500 max-w-xs mx-auto">
                                  {isLiveConnected ? 'Listening...' : 'Connect to start.'}
                              </p>
                              {liveConnectionError && (
                                <div className="mt-2 flex items-center justify-center gap-2 p-2 bg-red-50 text-red-600 rounded-lg text-xs border border-red-100 max-w-sm mx-auto animate-enter">
                                  <AlertCircle className="w-3.5 h-3.5" />
                                  <span>{liveConnectionError}</span>
                                </div>
                              )}
                          </div>

                          <button onClick={toggleLiveSession} className={`px-8 py-3 rounded-full font-medium transition-all transform hover:scale-105 active:scale-95 shadow-lg flex items-center gap-3 ${isLiveConnected ? 'bg-white text-rose-500 border border-rose-100' : 'bg-black text-white'}`}>
                              {isLiveConnected ? <><MicOff className="w-5 h-5" /> End Session</> : liveConnectionError ? <><RefreshCw className="w-5 h-5" /> Retry Connection</> : <><Mic className="w-5 h-5" /> Start Conversation</>}
                          </button>
                      </div>
                  </div>

               
                
                  <div className={`absolute top-0 right-0 h-full bg-gray-50/50 transition-all duration-700 ease-[cubic-bezier(0.25,1,0.5,1)] flex flex-col border-l border-gray-200 overflow-hidden ${liveDiagramCode ? 'w-1/2 translate-x-0 opacity-100' : 'w-1/2 translate-x-full opacity-0'}`}>
                      <div className="p-4 border-b border-gray-200 bg-white flex items-center justify-between">
                          <div className="flex items-center gap-2">
                              <Layout className="w-4 h-4 text-gray-500" />
                              <span className="text-xs font-bold uppercase tracking-wider text-gray-600 font-display">Live Architecture</span>
                          </div>
                          <div className="flex gap-2">
                             <button className="p-1.5 hover:bg-gray-100 rounded text-gray-400"><Maximize2 className="w-3.5 h-3.5" /></button>
                          </div>
                      </div>
                      <div className="flex-1 p-0 overflow-hidden flex flex-col bg-white relative">
                           {liveDiagramCode && (
                             <Mermaid 
                                chart={liveDiagramCode} 
                                mode="fullscreen" 
                                onCodeChange={(newCode) => setLiveDiagramCode(newCode)}
                             />
                           )}
                      </div>
                  </div>
              </div>
          ) : (

              <div className="flex-1 overflow-y-auto no-scrollbar p-0 pb-44 scroll-smooth" ref={scrollContainerRef}>
                {messages.length === 0 && currentMode === 'standard' ? (
                  <div className="h-full flex flex-col items-center justify-center relative -mt-10 px-4">
                    <div className="text-center z-10 space-y-4 max-w-2xl">
                        <div className="inline-flex items-center justify-center p-4 mb-6 bg-white rounded-3xl border shadow-sm border-gray-100 text-black">
                            <Terminal className="w-8 h-8" />
                        </div>
                        <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-black mb-2 animate-enter font-display">
                          MONKS <span className="text-gray-300 px-2">//</span> AI
                        </h1>
                        <div className="mt-8 flex flex-col items-center gap-1.5 font-mono text-[11px] text-gray-400 animate-enter">
                            <p>Neural interface ready</p>
                            <p className="flex items-center gap-2">Ready for instructions <span className="w-1.5 h-3 bg-black/20 animate-blink"></span></p>
                        </div>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-12 animate-enter">
                        <QuickAction icon={<Code className="w-4 h-4"/>} label="Code" />
                        <QuickAction icon={<Cpu className="w-4 h-4"/>} label="Arch" />
                        <QuickAction icon={<Zap className="w-4 h-4"/>} label="Debug" />
                        <QuickAction icon={<Globe className="w-4 h-4"/>} label="API" />
                    </div>
                  </div>
                ) : (
                  <div className="max-w-4xl mx-auto pt-8 px-6 space-y-8">
                    {messages.map((msg) => (
                      <div key={msg.id} className={`group flex flex-col gap-2 ${msg.role === 'user' ? 'items-end' : 'items-start'} animate-enter`}>
                        <div className="flex items-center gap-3 text-[10px] font-mono text-gray-400 uppercase tracking-wider mb-1 px-1">
                            <span>{msg.role}</span><span className="text-gray-200">|</span><span>{msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        {(msg as ExtendedMessage).interaction ? <InteractionCard msg={msg as ExtendedMessage} onResponse={handleInteractionResponse} /> : (
                             <div className={`max-w-[90%] md:max-w-[80%] p-5 rounded-2xl border ${msg.role === 'user' ? 'bg-black text-white border-black shadow-lg shadow-black/5' : 'bg-white text-black border-gray-100 shadow-sm'}`}>
                              <div className={`prose prose-sm max-w-none ${msg.role === 'user' ? 'prose-invert' : 'prose-neutral'} font-sans leading-relaxed`}>
                                <MarkdownRenderer content={msg.text} role={msg.role} />
                              </div>
                            </div>
                        )}
                      </div>
                    ))}
                    <div className="h-8 pl-4 flex items-center">
                        {isTyping && <div className="flex items-center gap-2 text-xs font-mono text-gray-400"><Loader2 className="w-3 h-3 animate-spin" /><span>GENERATING...</span></div>}
                        {!isTyping && agentStatus && <div className="flex items-center gap-2 text-xs font-mono text-blue-500 animate-pulse"><Activity className="w-3 h-3" /><span>{agentStatus}</span></div>}
                    </div>
                    {isReqFinished && (
                        <div className="flex flex-col sm:flex-row items-center justify-between p-4 bg-green-50 border border-green-100 rounded-xl animate-enter gap-4">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-full bg-green-100 flex items-center justify-center text-green-600"><CheckCircle2 className="w-5 h-5" /></div>
                                <div><h3 className="text-sm font-semibold text-green-900 font-display">Requirements Finalized</h3><p className="text-xs text-green-700">Project specifications generated.</p></div>
                            </div>
                            <div className="flex items-center gap-3">
                                <button onClick={handleDownloadPDF} className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 rounded-lg shadow-sm text-xs font-medium transition-colors group">
                                    <FileDown className="w-3.5 h-3.5 group-hover:text-blue-600" /> 
                                    <span>Export PDF</span>
                                </button>
                                <button onClick={handleOpenWindsurf} className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 rounded-lg shadow-sm text-xs font-medium transition-colors group">
                                    <ExternalLink className="w-3.5 h-3.5 group-hover:text-blue-600" /> 
                                    <span>{isLaunched ? launchMessage : launchMessage}</span>
                                </button>
                                <button onClick={handleDownloadProject} className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg shadow-sm text-xs font-medium transition-colors">
                                    <FolderArchive className="w-4 h-4" /> 
                                    <span>Download ZIP</span>
                                </button>
                            </div>
                        </div>
                    )}
                    <div ref={messagesEndRef} />
                  </div>
                )}
              </div>
          )}

          
          {currentMode !== 'live' && (
              <div className={`absolute bottom-0 left-0 right-0 p-6 flex justify-center z-50 pointer-events-none transition-opacity duration-300 ${pendingInteraction ? 'opacity-0' : 'opacity-100'}`}>
                <div className="w-full max-w-3xl pointer-events-auto">
                    <div className={`relative group rounded-2xl border border-white/40 bg-white/60 backdrop-blur-xl shadow-lg transition-all ring-1 ring-white/40 ${currentMode === 'requirements' ? 'ring-blue-100' : ''}`}>
                        <div className="flex items-start p-2.5 gap-3">
                            <div className="mt-3 pl-2 text-gray-400 group-focus-within:text-black transition-colors"><Command className="w-4 h-4" /></div>
                            <textarea value={inputValue} onChange={(e) => setInputValue(e.target.value)} onKeyDown={handleKeyDown} disabled={!!pendingInteraction} placeholder={currentMode === 'requirements' ? "Tell me about your software idea..." : "Ask anything..."} className="w-full bg-transparent border-none outline-none resize-none text-black font-medium text-sm h-12 py-2.5 placeholder-gray-500/60 font-display" style={{ minHeight: '3rem' }} />
                            <button onClick={handleSend} disabled={!inputValue.trim() || isTyping || !!pendingInteraction} className={`mt-1 p-2 text-white rounded-xl transition-all w-10 h-10 flex items-center justify-center shrink-0 ${currentMode === 'requirements' ? 'bg-blue-600' : 'bg-black'}`}>
                                {isTyping ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                            </button>
                        </div>
                        <div className="px-5 py-2 border-t border-black/5 flex items-center justify-between text-[10px] font-mono text-gray-500 uppercase tracking-wider rounded-b-2xl bg-white/10">
                            <span className="flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${currentMode === 'requirements' ? 'bg-blue-500' : 'bg-emerald-500'}`}></span>{currentMode === 'requirements' ? 'REQUIREMENTS AGENT' : 'GEMINI PRO'}</span>
                            <span className="opacity-60">{inputValue.length} chars</span>
                        </div>
                    </div>
                </div>
              </div>
          )}
        </div>

    
        {currentMode === 'requirements' && (
            <div className="w-[300px] border-l border-gray-100 bg-gray-50/50 hidden lg:flex flex-col">
                <div className="p-4 border-b border-gray-100 flex items-center gap-2"><ListTodo className="w-4 h-4 text-gray-500" /><span className="text-xs font-semibold text-gray-600 uppercase tracking-wider font-display">Specification</span></div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {Object.keys(requirementsData).length === 0 ? (
                        <div className="text-center py-10 opacity-40"><Layers className="w-8 h-8 mx-auto mb-2" /><p className="text-xs">No sections yet.</p></div>
                    ) : (
                        SRS_ORDER.map((title, i) => {
                           if (!requirementsData[title]) return null;
                           const content = requirementsData[title];
                           return (
                            <div key={i} className="animate-enter p-3 bg-white border border-gray-100 rounded-xl shadow-sm hover:shadow-md transition-shadow cursor-default group/item">
                                <div className="flex items-center gap-2 mb-1">
                                    <div className="w-5 h-5 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                                      {content.includes('mermaid') ? <Cpu className="w-3 h-3" /> : <Check className="w-3 h-3" />}
                                    </div>
                                    <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wide font-display truncate" title={title}>{title}</h3>
                                </div>
                                <div className="text-[10px] text-gray-500 line-clamp-2 pl-7">{content.slice(0, 100).replace(/[#*`]/g, '')}...</div>
                            </div>
                           );
                        })
                    )}
                </div>
            </div>
        )}
      </div>
    </div>
  );
};

const QuickAction: React.FC<{ icon: React.ReactNode; label: string }> = ({ icon, label }) => (
    <button className="flex flex-col items-center justify-center gap-3 px-6 py-6 border border-gray-100/80 rounded-2xl hover:border-black/10 hover:bg-white transition-all group bg-white/50">
        <span className="text-gray-400 group-hover:text-black transition-colors p-2 bg-gray-50 group-hover:bg-black/5 rounded-lg">{icon}</span>
        <span className="text-[11px] font-mono font-medium text-gray-400 group-hover:text-black uppercase tracking-wide transition-colors">{label}</span>
    </button>
);

export default ChatInterface;