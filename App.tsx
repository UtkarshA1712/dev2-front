import React, { useState } from 'react';
import Sidebar from './components/Sidebar';
import ChatInterface from './components/ChatInterface';
import { Message } from './types';

const App: React.FC = () => {
  const [messages, setMessages] = useState<Message[]>([]);

  const handleNewChat = () => {
    setMessages([]);
  };

  return (
    <div className="flex h-screen bg-white text-black font-sans overflow-hidden selection:bg-black selection:text-white relative">
      <Sidebar onNewChat={handleNewChat} />
      
      <main className="flex-1 flex flex-col relative ml-[60px] h-full z-10 transition-all duration-300">
        <ChatInterface messages={messages} setMessages={setMessages} />
      </main>
    </div>
  );
};

export default App;