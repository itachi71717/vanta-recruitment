export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { searchAllBoards, searchJobicy, searchRemoteOK, searchHimalayas, SALES_KEYWORDS } from "@/lib/jobBoards";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const keyword = searchParams.get("q") || "appointment setter";
  const source = searchParams.get("source") || "all";

  try {
    let jobs;
    if (source === "jobicy") jobs = await searchJobicy(keyword);
    else if (source === "remoteok") jobs = await searchRemoteOK(keyword);
    else if (source === "himalayas") jobs = await searchHimalayas(keyword);
    else jobs = await searchAllBoards(keyword);

    return NextResponse.json({ jobs, keywords: SALES_KEYWORDS, total: jobs.length });
  } catch (error) {
    return NextResponse.json({ error: "Search failed", jobs: [] }, { status: 500 });
  }
}
