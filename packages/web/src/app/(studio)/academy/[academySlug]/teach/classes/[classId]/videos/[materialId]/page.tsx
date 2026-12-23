import {requireAcademyRoute} from "@/lib/academy-route";
import {VideoClassViewingReport} from "@/components/video/video-class-report";
import { pageTitle } from '@/lib/page-title';
export const generateMetadata = pageTitle('courses', 'title');

export default async function Page({params}:{params:Promise<{academySlug:string;classId:string;materialId:string}>}){const {academySlug,classId,materialId}=await params,{academyId}=await requireAcademyRoute(academySlug);return <VideoClassViewingReport academyId={academyId} materialId={materialId} classId={classId}/>;}
