import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
const r = Router();

r.post("/register", async (req,res)=>{
const { email, password, name } = req.body;
const exists = await User.findOne({ email });
if (exists) return res.status(409).json({ msg:"Email exists" });
const hash = await bcrypt.hash(password, 10);
const u = await User.create({ email, password:hash, name });
res.json({ id: u._id });
});

r.post("/login", async (req,res)=>{
const { email, password } = req.body;
const u = await User.findOne({ email });
if(!u) return res.status(401).json({ msg:"Invalid" });
const ok = await bcrypt.compare(password, u.password);
if(!ok) return res.status(401).json({ msg:"Invalid" });
const token = jwt.sign({ uid: u._id }, process.env.JWT_SECRET, { expiresIn:"1d" });
res.json({ token });
});

export default r;