import { IntelligencePost } from "../types";

export const conductIntelligenceSearch = async (query: string): Promise<IntelligencePost[]> => {
  try {
    const response = await fetch("/api/intelligence/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    });

    if (!response.ok) {
      const contentType = response.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Search failed with status ${response.status}`);
      } else {
        const text = await response.text();
        console.error("Non-JSON error response:", text.slice(0, 200));
        throw new Error(`Server returned non-JSON response (Status ${response.status}). The server might be down or restarting.`);
      }
    }

    const contentType = response.headers.get("content-type");
    if (!contentType || !contentType.includes("application/json")) {
      const text = await response.text();
      console.error("Unexpected content type:", contentType, text.slice(0, 200));
      throw new Error("Server returned an invalid response format. Please try again in a moment.");
    }

    const data = await response.json();
    
    if (Array.isArray(data)) {
      return data.map((item: any, idx: number) => ({
        id: `search-result-${Date.now()}-${idx}`,
        type: 'Global',
        title: item.title || 'Signal Detected',
        content: item.content || 'Intelligence gathering incomplete.',
        topic: item.topic || 'General',
        source: item.source || 'Open Source Intelligence',
        link: item.link || '#',
        relevance: item.relevance || 50,
        createdAt: new Date().toISOString(),
        imageUrl: `https://images.unsplash.com/photo-1550751827-4bd374c3f58b?auto=format&fit=crop&q=80&w=800&sig=${idx % 10}`
      }) as IntelligencePost);
    }
    
    return [];
  } catch (error) {
    console.error("AI Intelligence Search Failed:", error);
    throw error;
  }
};
