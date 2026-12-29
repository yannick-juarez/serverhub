import { apiRequest } from './http';

export type Feed = {
  id: string;
  name: string;
  m3uUrl: string;
  type: 'tv' | 'cctv' | 'feed';
  country: string | null;
  category: string | null;
};
type FeedInput = Omit<Feed, 'id'>;

export const fetchFeeds = (): Promise<Feed[]> => apiRequest('/feeds');
export const createFeed = (input: FeedInput): Promise<Feed> => apiRequest('/feeds', { method: 'POST', body: input });
export const updateFeed = (id: string, input: FeedInput): Promise<Feed> => apiRequest(`/feeds/${encodeURIComponent(id)}`, { method: 'PUT', body: input });
export const deleteFeed = (id: string): Promise<void> => apiRequest(`/feeds/${encodeURIComponent(id)}`, { method: 'DELETE' });
