
const API_BASE = "http://localhost:8000";

// --- Standard Chat ---
export const streamChatResponse = async (
  message: string,
  history: { role: string; parts: any[] }[],
  onChunk: (text: string) => void,
) => {
  try {
    // Map history to match backend ChatRequest expectation
    const mappedHistory = history.map(msg => ({
        role: msg.role === 'model' ? 'model' : 'user',
        parts: msg.parts.map(p => {
            const part: any = {};
            if (p.text) part.text = p.text;
            // Handle generic object structure for function calls/responses if present
            if (p.functionCall || p.function_call) part.function_call = p.functionCall || p.function_call;
            if (p.functionResponse || p.function_response) part.function_response = p.functionResponse || p.function_response;
            return part;
        })
    }));

    const response = await fetch(`${API_BASE}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        history: mappedHistory
      }),
    });

    if (!response.body) throw new Error("No response body");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      onChunk(chunk);
    }
  } catch (error: any) {
    console.error("Chat Error:", error);
    onChunk(`\n\n**Error**: ${error.message || "Failed to connect to backend."}`);
  }
};

// --- Requirements Agent ---
export const streamAgentResponse = async (
    payload: { 
        message?: string | null, 
        history: any[], 
        tool_responses?: any[] | null 
    },
    onData: (data: any) => void
) => {
    try {
        const mappedHistory = payload.history.map(msg => ({
            role: msg.role === 'model' ? 'model' : 'user',
            parts: msg.parts.map((p: any) => {
                const part: any = {};
                if (p.text) part.text = p.text;
                if (p.functionCall || p.function_call) part.function_call = p.functionCall || p.function_call;
                if (p.functionResponse || p.function_response) part.function_response = p.functionResponse || p.function_response;
                return part;
            })
        }));

        const body: any = {
            history: mappedHistory
        };

        if (payload.message) {
            body.message = payload.message;
        }
        
        if (payload.tool_responses) {
            body.tool_responses = payload.tool_responses.map(tr => ({
                function_response: tr.functionResponse || tr.function_response
            }));
        }

        const response = await fetch(`${API_BASE}/agent/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });

        if (!response.body) throw new Error("No response body");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            buffer += decoder.decode(value, { stream: true });
            
            // Handle NDJSON (Newlines Delimited JSON)
            const lines = buffer.split("\n");
            // Keep the last incomplete line in the buffer
            buffer = lines.pop() || "";

            for (const line of lines) {
                if (!line.trim()) continue;
                try {
                    const data = JSON.parse(line);
                    onData(data);
                } catch (e) {
                    console.error("JSON Parse Error", e);
                }
            }
        }
    } catch (error: any) {
        console.error("Agent API Error", error);
        onData({ error: error.message });
    }
};