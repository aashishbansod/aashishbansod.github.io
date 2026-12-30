import {NextRequest} from "next/server";
import {mentor} from "@/services/mentor.service";
export const GET=(req:NextRequest)=>mentor(req,true);
export const POST=GET;
