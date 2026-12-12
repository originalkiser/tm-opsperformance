import { createContext, useContext } from 'react'

export const UpdateContext = createContext(null)
export const useUpdate = () => useContext(UpdateContext)
