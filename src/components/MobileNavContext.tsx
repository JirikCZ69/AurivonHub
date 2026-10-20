'use client';
import React, { createContext, useContext, useState } from "react";

interface MobileNavContextType {
  isOpen: boolean;
  setIsOpen: (val: boolean) => void;
  toggle: () => void;
}

const MobileNavContext = createContext<MobileNavContextType | undefined>(undefined);

export function MobileNavProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const toggle = () => setIsOpen((prev) => !prev);
  return (
    <MobileNavContext.Provider value={{ isOpen, setIsOpen, toggle }}>
      {children}
    </MobileNavContext.Provider>
  );
}

export function useMobileNav() {
  const context = useContext(MobileNavContext);
  if (!context) throw new Error("useMobileNav must be used within MobileNavProvider");
  return context;
}
