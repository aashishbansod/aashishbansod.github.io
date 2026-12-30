import {NextRequest} from "next/server";
import {mentor} from "@/services/mentor.service";
export const GET=(req:NextRequest)=>mentor(req,false);
export const POST=GET;
