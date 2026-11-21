import { createContext, useContext } from 'react';

// Contexto dos avisos rápidos. O provedor está em Toast.jsx; quem usa chama: const avisar = useToast(); avisar('Salvo', 'sucesso').
export const ToastContexto = createContext(() => {});
export const useToast = () => useContext(ToastContexto);
