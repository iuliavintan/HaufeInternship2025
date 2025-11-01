import { Router } from "express";
import Item from "../models/Item.js";
const r = Router();

r.get("/", async (_req,res)=> res.json(await Item.find().sort("-createdAt")));
r.post("/", async (req,res)=> res.json(await Item.create(req.body)));
r.put("/:id", async (req,res)=> res.json(await Item.findByIdAndUpdate(req.params.id, req.body, {new:true})));
r.delete("/:id", async (req,res)=> { await Item.findByIdAndDelete(req.params.id); res.json({ok:true}); });

export default r;