import { createContext } from 'react';

export type UserAvatarShape = 'square' | 'round';
export const UserAvatarShapeContext = createContext<UserAvatarShape>('square');
