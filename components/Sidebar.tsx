import React from 'react';
import {
  Plus,
  MessageSquare,
  Settings,
  Terminal,
  MoreHorizontal,
  Search
} from 'lucide-react';

interface SidebarProps {
  onNewChat: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ onNewChat }) => {
  return (
    <div className="fixed left-0 top-0 h-full w-[60px] hover:w-[280px] bg-white border-r border-gray-100 flex flex-col z-50 transition-all duration-300 ease-in-out group shadow-[0_0_15px_rgba(0,0,0,0.02)] hover:shadow-xl overflow-hidden">

      <div className="p-3 mb-2 flex flex-col gap-2">
        <div className="h-10 w-10 flex items-center justify-center rounded-lg bg-black text-white mb-4 shrink-0">
             <Terminal className="w-5 h-5" />
        </div>
        
        <button 
          onClick={onNewChat}
          className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-gray-50 text-gray-600 hover:text-black transition-colors w-full overflow-hidden whitespace-nowrap"
        >
          <div className="w-5 h-5 flex items-center justify-center shrink-0">
             <Plus className="w-5 h-5" />
          </div>
          <span className="text-sm font-medium opacity-0 group-hover:opacity-100 transition-opacity duration-200 delay-75">New Session</span>
        </button>

        <button className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-gray-50 text-gray-600 hover:text-black transition-colors w-full overflow-hidden whitespace-nowrap">
          <div className="w-5 h-5 flex items-center justify-center shrink-0">
             <Search className="w-4 h-4" />
          </div>
          <span className="text-sm font-medium opacity-0 group-hover:opacity-100 transition-opacity duration-200 delay-75">Search</span>
        </button>
      </div>


      <div className="flex-1 overflow-y-auto no-scrollbar px-3 pb-4">
        <div className="mb-6 opacity-0 group-hover:opacity-100 transition-opacity duration-300 delay-100 w-full">
            <h3 className="text-[10px] font-mono text-gray-400 uppercase tracking-wider mb-3 px-2">Recent Sessions</h3>
            <div className="space-y-1">
                <SessionItem title="API Integration Logic" time="2m ago" active />
                <SessionItem title="Database Schema Design" time="4h ago" />
                <SessionItem title="React Component Opt" time="1d ago" />
                <SessionItem title="System Architecture" time="2d ago" />
            </div>
        </div>
        
        <div className="mb-6 opacity-0 group-hover:opacity-100 transition-opacity duration-300 delay-100 w-full">
            <h3 className="text-[10px] font-mono text-gray-400 uppercase tracking-wider mb-3 px-2">Previous 7 Days</h3>
            <div className="space-y-1">
                <SessionItem title="Landing Page Copy" time="3d ago" />
                <SessionItem title="Authentication Flow" time="4d ago" />
                <SessionItem title="Docker Config" time="5d ago" />
            </div>
        </div>
      </div>


      <div className="p-3 mt-auto border-t border-gray-50">
        <button className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-gray-50 text-gray-600 hover:text-black transition-colors w-full overflow-hidden whitespace-nowrap">
            <div className="w-5 h-5 flex items-center justify-center shrink-0">
                <Settings className="w-5 h-5" />
            </div>
            <span className="text-sm font-medium opacity-0 group-hover:opacity-100 transition-opacity duration-200 delay-75">Settings</span>
        </button>
      </div>
    </div>
  );
};

const SessionItem: React.FC<{ title: string; time: string; active?: boolean }> = ({ title, time, active }) => (
    <button className={`w-full text-left px-2 py-2 rounded-md group/item flex items-center justify-between ${active ? 'bg-gray-100 text-black' : 'text-gray-500 hover:bg-gray-50 hover:text-black'} transition-colors`}>
        <div className="flex items-center gap-3 overflow-hidden">
            <MessageSquare className="w-4 h-4 shrink-0 opacity-50" />
            <span className="text-sm truncate font-medium">{title}</span>
        </div>
    </button>
);

export default Sidebar;