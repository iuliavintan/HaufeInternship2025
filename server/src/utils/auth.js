import jwt from "jsonwebtoken";
export const auth = (req,res,next)=>{
const h = req.headers.authorization || "";
const t = h.startsWith("Bearer ") ? h.slice(7) : null;
if(!t) return res.status(401).json({msg:"No token"});
try { req.userId = jwt.verify(t, process.env.JWT_SECRET).uid; next(); }
catch { return res.status(401).json({msg:"Invalid token"}); }
};