declare module "yt-search" {
  interface VideoResult {
    title: string;
    url: string;
    timestamp: string;
    thumbnail?: string;
    videoId: string;
  }

  interface SearchResult {
    videos: VideoResult[];
  }

  function ytSearch(query: string): Promise<SearchResult>;
  function ytSearch(options: { videoId: string }): Promise<VideoResult>;
  export default ytSearch;
}
