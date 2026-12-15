import {SCENES,summarize} from "./tle-report.js";
import {identifier,quality,generationConsistency} from "./tle-metrics.js";
import {buildTimeline,reportSections} from "./tle-analysis.js";

// Only the diagnostic schema is imported. Arbitrary JSON, DOM descriptions, URLs and
// host payloads are never carried into storage or re-exported.
const keys=new Set((`resource scrollCount inputCount changeCount clickCount guide activeMaxFrameGapMs activeFrameGapsOver50 scrollSpanMs hostReadyMs guideUiMs goal reason windows effectiveMs outsideMs mode targetFloors confirmedFloors wizard batch index cohortIndex cohort skipped
chat transitions initial before end changed stable loaded phase total contextLength mountedSource confidence visible visibleStatus virtualization managed detached maxConfirmed unsettled triggerSource eventMs firstFrameMs secondFrameMs settleMs quietSource CHAT_LOADED declaration
behavior behaviorType steps rounds round confirmation triggerCount triggerOffsetMs confirmationMs generationEndedMs generationDurationMs latestVisible prefixHidden autoEnabled keepCount domNodes styleSheets listenerOpen observedTargets intervalOpen listenerAdds listenerRemoves listenerUncertain explicitOpen activeTargets lifecycle created observeCalls unobserveCalls disconnectCalls scheduled cancelCalls matchedCancels openAtStop overflow sourceOverflow hookMs scope id schemaVersion scene control comparison plan cohort expectedCoreVersion expectedChannel observedCoreVersion observedChannel verification requestedSeconds durationMs environment before after endFloors endMounted reportProcessingMs failures eventTiming coreSampler
page events startup runtime issues browserStartEpochMs coreObservedMs samplerStartedAt loaderStartEpochMs coreClock offsetMs uncertaintyMs
turbo stVersion ttVersion hostVersionStatus platform browser os devicePlatform cpuCores deviceMemoryGiB screenWidth screenHeight width height dpr floors mounted mountedDom characterCount worldbookCount resourceCountStatus characters worldbooks boosts workload deviceId taskId resourceScale cache
version api ready health loader channel bootstrap packages enabled status source coreVersion startSource loaderCompletionStatus loaderToCoreEntryMs coreToReadyMs totalToCoreReadyMs loaderStartupTotalMs postCoreReadyLoaderMs allEnabledPackagesReadyMs buildIdentity bundleSha256 loaderSha256 loaderSourceCommit bundleVersion revision format restoreMode restoreMs yieldWaitMs backgroundMs stages name packageId initMs initCount failedInits startOffsetMs bytes route possiblyTruncated
longtask longFrame interaction maxFrameGapMs frameGapsOver50 frames hidden samplingMs memory overhead beforeBytes afterBytes deltaBytes callbacksMs setupMs cleanupMs callbackCount ratio totalMs maxMs blockingMs forcedLayoutMs details dropped count limit retention firstMs lastMs counts subscriptions actions actionStats scrollEvents inputs timeline
generation sessions started completed stopped interrupted duplicateStarts orphanEnds orphanStreams incomplete startMs firstStreamMs lastStreamMs endMs observedUntilMs activeMs streamHz streamEvents maxStreamGapMs startObserved longtaskCount longtaskOverlapMs longFrameCount longFrameOverlapMs
kind nextFrameMs transitionMs state firstVisibleMs postVisibleFrameMs domUpdateSpanMs dataReadyMs dataReadyStatus panelEnd panelMutations firstPanelChangeMs lastPanelChangeMs quietConfirmedMs openOrdinal cacheState closeMs correlation retained
scripts sourceType charPosition scriptsDropped identityStatus styleToEndMs interactionId types eventCount representative inputDelayMs processingMs presentationMs target delayMs handlerMs observedUniqueLowerBound unidentifiedEvents overflowEvents identityLimit
timing capabilities operations observers scheduler observerLifecycle synchronous attribution owners sources functions verifiedModules identities coverage longTasks activity
calls totalDurationMs maxDurationMs forcedStyleAndLayoutMs records addedNodes removedNodes p95Ms averageMs registered active disconnected cleanupCount moduleId moduleVersion observerType operation label owner evidence sourceId function sourceCharPosition sourceLineNumber sourceColumnNumber extensionId conflict
framesProcessed framesWithScriptEvidence sourceIdentityOverflowEntries longTaskObserverProcessingMs longFrameObserverProcessingMs blockingDurationMs renderPhaseMs styleAndLayoutPhaseMs longFrames scriptMs attributedMs unknownMs percent framesWithScripts executionOffsetMs
longTaskCount longTaskDurationMs longTaskMaxDurationMs longAnimationFrameCount longAnimationFrameDurationMs longAnimationFrameMaxDurationMs memoryDeltaBytes tleActivityDetailsDropped duringGeneration overlapDurationMs
eventsObserved streamEventTrackingAvailable startedCount endedCount stoppedCount interruptedCount activeDurationMs streamEventCount firstStreamEventOffsetMs lastStreamEventOffsetMs longTasksDuringGeneration longTaskDurationDuringGenerationMs longAnimationFramesDuringGeneration longAnimationFrameDurationDuringGenerationMs
generationType rawStartedCount ignoredStartedCount completedCount streamEventsOutsideGenerationCount excludedStarts dryRun quiet impersonate GENERATION_STARTED GENERATION_ENDED GENERATION_STOPPED STREAM_TOKEN_RECEIVED CHAT_CHANGED MESSAGE_SENT MESSAGE_RECEIVED MESSAGE_DELETED MESSAGE_SWIPED CHARACTER_MESSAGE_RENDERED USER_MESSAGE_RENDERED`).split(/\s+/));

function project(value,key="",depth=0,budget={n:0}) {
  if(++budget.n>250000 || depth>18) throw Error("Report structure exceeds import limit");
  if(value===null || typeof value==="boolean") return value;
  if(typeof value==="number") return Number.isFinite(value)?value:null;
  if(typeof value==="string") {
    if(key==="platform" && ["ST / web","TT"].includes(value)) return value;
    if(key==="browser" && /^(?:Chrome|Edg|Firefox|Version)\/[\d.]+$/.test(value)) return value;
    if(key==="id" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return value;
    return identifier(value);
  }
  if(Array.isArray(value)) return value.slice(0,1024).map(v=>project(v,key,depth+1,budget));
  if(value && typeof value==="object") {
    const out={};
    for(const [k,v] of Object.entries(value)) {
      if(!keys.has(k)) continue;
      // Boost setting names are extensible, values are restricted to boolean/number.
      if(k==="boosts") out[k]=Object.fromEntries(Object.entries(v||{}).slice(0,100)
        .filter(([name,x])=>identifier(name)&&(typeof x==="boolean"||Number.isFinite(x))));
      else out[k]=project(v,k,depth+1,budget);
    }
    return out;
  }
  return null;
}

export function readReportBundle(text) {
  if(typeof text!=="string" || text.length>10_000_000) throw Error("JSON must be at most 10 MB");
  const input=JSON.parse(text);
  if(input.format!=="Freesia Turbo / TLE" || ![1,2].includes(input.schemaVersion) || !Array.isArray(input.reports)) throw Error("Unsupported diagnostic schema");
  const records=[];
  for(const raw of input.reports.slice(-30)) {
    const run=project(raw);
    if(!Object.hasOwn(SCENES,run.scene)||!run.environment||!run.after||!run.page||!run.events||!Array.isArray(run.events.actions)||!Number.isFinite(run.durationMs)) throw Error("Invalid diagnostic record");
    run.events.counts ??= {};run.issues=Array.isArray(run.issues)?run.issues.filter(Boolean):[];
    run.schemaVersion=2;
    if(run.guide && (!Array.isArray(run.guide.windows) || !Number.isFinite(run.guide.effectiveMs) ||
      run.guide.windows.some(w=>!Number.isFinite(w?.offsetMs)||!Number.isFinite(w?.durationMs)||w.durationMs<0))) throw Error("Invalid windows");
    if(run.events.chat && (!Array.isArray(run.events.chat.transitions) || !run.events.chat.initial?.virtualization)) throw Error("Invalid chat observations");
    if(input.schemaVersion===1) run.issues.push("legacy-schema");
    if(input.schemaVersion===2 && !run.guide && ["chat","scroll","roundtrip"].includes(run.scene)) run.issues.push("legacy-schema");
    run.generationConsistency=generationConsistency(run.events.counts,run.runtime?.generation,run.events.excludedStarts);
    run.quality=quality(run);run.timeline=buildTimeline(run);run.sections=reportSections(run);
    const summary=summarize(run);
    run.quality.formalComparison=summary.comparisonEligible;
    records.push({summary,detail:run});
  }
  return records;
}
