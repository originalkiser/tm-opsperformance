import { createContext, useContext } from 'react'

export const PreviewAccount = createContext(null)
export const useAuth = () => useContext(PreviewAccount)
export const useDisplayAuth = useAuth
