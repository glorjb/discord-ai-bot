declare module "yt-search" {
  interface VideoResult {
    title: string;
    url: string;
    timestamp: string;
    thumbnail?: string;
    videoId: string;
    author?: { name?: string };
  }

  interface PlaylistVideoItem {
    title: string;
    videoId: string;
    duration?: { timestamp?: string };
    thumbnail?: string;
    author?: { name?: string };
  }

  interface PlaylistResult {
    title: string;
    url: string;
    thumbnail?: string;
    videos: PlaylistVideoItem[];
  }

  interface SearchResult {
    videos: VideoResult[];
  }

  function ytSearch(query: string): Promise<SearchResult>;
  function ytSearch(options: { videoId: string }): Promise<VideoResult>;
  function ytSearch(options: { listId: string }): Promise<PlaylistResult>;
  export default ytSearch;
}
