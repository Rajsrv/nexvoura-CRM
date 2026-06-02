import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, Company } from '../types';

export interface AuthContextType {
  user: UserProfile | null;
  company: Company | null;
}

export const AuthContext = createContext<AuthContextType>({ user: null, company: null });

export const useAuth = () => useContext(AuthContext);
