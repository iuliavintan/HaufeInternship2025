import mongoose from "mongoose";
const UserSchema = new mongoose.Schema({
email: { type:String, unique:true, required:true },
password: { type:String, required:true },
name: String
});
export default mongoose.model("User", UserSchema);