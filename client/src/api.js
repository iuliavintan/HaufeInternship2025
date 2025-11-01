export const API = import.meta.env.VITE_API || "http://localhost:4000";
export const authHeader = () => ({ "Authorization": `Bearer ${localStorage.getItem("t")||""}` });