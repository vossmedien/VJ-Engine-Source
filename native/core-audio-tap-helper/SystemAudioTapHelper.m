#import <CoreAudio/AudioHardware.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <dispatch/dispatch.h>
#import <Foundation/Foundation.h>
#import <math.h>
#import <signal.h>
#import <pthread.h>

typedef struct {
  pthread_mutex_t lock;
  UInt64 buffers;
  UInt64 lastPublishedBuffers;
  double rms;
  double peak;
  double maxRms;
  AudioStreamBasicDescription format;
} HelperState;

static volatile sig_atomic_t keepRunning = 1;

static void HandleSignal(int signalNumber) {
  (void)signalNumber;
  keepRunning = 0;
}

static NSString *Key(const char *value) {
  return [NSString stringWithUTF8String:value];
}

static NSString *JsonEscape(NSString *value) {
  NSMutableString *escaped = [value mutableCopy];
  [escaped replaceOccurrencesOfString:@"\\"
                            withString:@"\\\\"
                               options:0
                                 range:NSMakeRange(0, escaped.length)];
  [escaped replaceOccurrencesOfString:@"\""
                            withString:@"\\\""
                               options:0
                                 range:NSMakeRange(0, escaped.length)];
  return escaped;
}

static NSString *StatusString(OSStatus status) {
  if (status == noErr) {
    return @"noErr";
  }

  char text[5] = {0};
  text[0] = (char)((status >> 24) & 0xff);
  text[1] = (char)((status >> 16) & 0xff);
  text[2] = (char)((status >> 8) & 0xff);
  text[3] = (char)(status & 0xff);

  for (int index = 0; index < 4; index += 1) {
    if (text[index] < 32 || text[index] > 126) {
      return [NSString stringWithFormat:@"%d", status];
    }
  }

  return [NSString stringWithUTF8String:text];
}

static void PrintError(NSString *message) {
  printf(
      "{\"type\":\"error\",\"message\":\"%s\"}\n",
      JsonEscape(message).UTF8String);
}

static void PrintDiagnostic(NSString *message) {
  fprintf(stderr, "step=%s\n", JsonEscape(message).UTF8String);
  fflush(stderr);
}

static BOOL ReadObjectString(
    AudioObjectID objectID,
    AudioObjectPropertySelector selector,
    NSString **value) {
  AudioObjectPropertyAddress address = {
    selector,
    kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyElementMain,
  };
  CFStringRef stringValue = NULL;
  UInt32 size = sizeof(CFStringRef);
  OSStatus status = AudioObjectGetPropertyData(
      objectID,
      &address,
      0,
      NULL,
      &size,
      &stringValue);

  if (status != noErr || stringValue == NULL) {
    PrintError(
        [NSString stringWithFormat:@"read-string:%@", StatusString(status)]);
    return NO;
  }

  *value = CFBridgingRelease(stringValue);
  return YES;
}

static BOOL GetDefaultSystemOutput(
    AudioDeviceID *deviceID,
    NSString **deviceUID) {
  AudioObjectPropertyAddress address = {
    kAudioHardwarePropertyDefaultSystemOutputDevice,
    kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyElementMain,
  };
  UInt32 size = sizeof(AudioDeviceID);
  OSStatus status = AudioObjectGetPropertyData(
      kAudioObjectSystemObject,
      &address,
      0,
      NULL,
      &size,
      deviceID);

  if (status != noErr || *deviceID == kAudioObjectUnknown) {
    PrintError(
        [NSString stringWithFormat:@"default-output:%@", StatusString(status)]);
    return NO;
  }

  return ReadObjectString(*deviceID, kAudioDevicePropertyDeviceUID, deviceUID);
}

static BOOL GetTapFormat(
    AudioObjectID tapID,
    AudioStreamBasicDescription *format) {
  AudioObjectPropertyAddress address = {
    kAudioTapPropertyFormat,
    kAudioObjectPropertyScopeGlobal,
    kAudioObjectPropertyElementMain,
  };
  UInt32 size = sizeof(AudioStreamBasicDescription);
  OSStatus status = AudioObjectGetPropertyData(
      tapID,
      &address,
      0,
      NULL,
      &size,
      format);

  if (status != noErr) {
    PrintError(
        [NSString stringWithFormat:@"tap-format:%@", StatusString(status)]);
    return NO;
  }

  return YES;
}

static double Clamp01(double value) {
  if (!isfinite(value)) {
    return 0;
  }

  return fmin(1, fmax(0, value));
}

static void UpdateState(
    HelperState *state,
    const AudioBufferList *inputData) {
  if (inputData == NULL) {
    return;
  }

  double sum = 0;
  double peak = 0;
  UInt64 samples = 0;

  for (UInt32 index = 0; index < inputData->mNumberBuffers; index += 1) {
    const AudioBuffer buffer = inputData->mBuffers[index];
    const UInt32 count = buffer.mDataByteSize / sizeof(Float32);
    const Float32 *values = (const Float32 *)buffer.mData;

    if (values == NULL) {
      continue;
    }

    for (UInt32 sample = 0; sample < count; sample += 1) {
      const double value = values[sample];
      const double absolute = fabs(value);
      sum += value * value;
      peak = fmax(peak, absolute);
    }
    samples += count;
  }

  if (samples == 0) {
    return;
  }

  const double rms = sqrt(sum / (double)samples);

  pthread_mutex_lock(&state->lock);
  state->buffers += 1;
  state->rms = rms;
  state->peak = peak;
  state->maxRms = fmax(state->maxRms, rms);
  pthread_mutex_unlock(&state->lock);
}

static void PublishFrame(HelperState *state) {
  pthread_mutex_lock(&state->lock);
  const UInt64 buffers = state->buffers;
  const double rms = state->rms;
  const double peak = state->peak;
  state->lastPublishedBuffers = buffers;
  pthread_mutex_unlock(&state->lock);

  const double low = Clamp01(rms * 2.8);
  const double mid = Clamp01(peak * 1.2);
  const double high = Clamp01(fmax(0, peak - rms) * 1.8);

  printf(
      "{\"type\":\"frame\",\"energy\":%.8f,"
      "\"bands\":{\"low\":%.6f,\"mid\":%.6f,\"high\":%.6f},"
      "\"buffers\":%llu}\n",
      Clamp01(rms),
      low,
      mid,
      high,
      buffers);
}

int main(void) {
  @autoreleasepool {
    setbuf(stdout, NULL);
    signal(SIGTERM, HandleSignal);
    signal(SIGINT, HandleSignal);

	    AudioDeviceID outputID = kAudioObjectUnknown;
	    NSString *outputUID = nil;
	    PrintDiagnostic(@"default-output");
	    if (!GetDefaultSystemOutput(&outputID, &outputUID)) {
	      return 1;
	    }

    CATapDescription *tapDescription =
        [[CATapDescription alloc] initStereoGlobalTapButExcludeProcesses:@[]];
    tapDescription.name = @"VJ Engine System Audio";
    tapDescription.privateTap = YES;
    tapDescription.muteBehavior = CATapUnmuted;

	    AudioObjectID tapID = kAudioObjectUnknown;
	    PrintDiagnostic(@"create-tap");
	    OSStatus status = AudioHardwareCreateProcessTap(tapDescription, &tapID);
    if (status != noErr) {
      PrintError(
          [NSString stringWithFormat:@"create-tap:%@", StatusString(status)]);
      return 1;
    }

    NSString *aggregateUID =
        [@"de.vossmedien.vjengine.system-audio."
         stringByAppendingString:NSUUID.UUID.UUIDString];
    NSDictionary *tap = @{
      Key(kAudioSubTapUIDKey): tapDescription.UUID.UUIDString,
      Key(kAudioSubTapDriftCompensationKey): @YES,
    };
    NSDictionary *aggregate = @{
      Key(kAudioAggregateDeviceNameKey): @"VJ Engine System Audio",
      Key(kAudioAggregateDeviceUIDKey): aggregateUID,
      Key(kAudioAggregateDeviceMainSubDeviceKey): outputUID,
      Key(kAudioAggregateDeviceIsPrivateKey): @YES,
      Key(kAudioAggregateDeviceIsStackedKey): @NO,
      Key(kAudioAggregateDeviceTapAutoStartKey): @YES,
      Key(kAudioAggregateDeviceSubDeviceListKey): @[
        @{
          Key(kAudioSubDeviceUIDKey): outputUID,
        },
      ],
      Key(kAudioAggregateDeviceTapListKey): @[ tap ],
    };

	    AudioObjectID aggregateID = kAudioObjectUnknown;
	    PrintDiagnostic(@"create-aggregate");
	    status = AudioHardwareCreateAggregateDevice(
        (__bridge CFDictionaryRef)aggregate,
        &aggregateID);
    if (status != noErr) {
      PrintError(
          [NSString stringWithFormat:@"create-aggregate:%@",
                                     StatusString(status)]);
      AudioHardwareDestroyProcessTap(tapID);
      return 1;
    }

    HelperState *state = calloc(1, sizeof(HelperState));
    if (state == NULL) {
      PrintError(@"allocation");
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      return 1;
    }

	    pthread_mutex_init(&state->lock, NULL);
	    PrintDiagnostic(@"get-format");
	    if (!GetTapFormat(tapID, &state->format)) {
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      pthread_mutex_destroy(&state->lock);
      free(state);
      return 1;
    }

	    AudioDeviceIOProcID ioProcID = NULL;
	    dispatch_queue_t ioQueue =
	        dispatch_queue_create("de.vossmedien.vjengine.system-audio", NULL);
	    PrintDiagnostic(@"create-io");
	    status = AudioDeviceCreateIOProcIDWithBlock(
        &ioProcID,
        aggregateID,
        ioQueue,
        ^(
            const AudioTimeStamp *inNow,
            const AudioBufferList *inInputData,
            const AudioTimeStamp *inInputTime,
            AudioBufferList *outOutputData,
            const AudioTimeStamp *inOutputTime) {
          (void)inNow;
          (void)inInputTime;
          (void)outOutputData;
          (void)inOutputTime;
          UpdateState(state, inInputData);
        });
    if (status != noErr) {
      PrintError(
          [NSString stringWithFormat:@"create-io:%@", StatusString(status)]);
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      pthread_mutex_destroy(&state->lock);
      free(state);
      return 1;
    }

	    PrintDiagnostic(@"start");
	    status = AudioDeviceStart(aggregateID, ioProcID);
    if (status != noErr) {
      PrintError(
          [NSString stringWithFormat:@"start:%@", StatusString(status)]);
      AudioDeviceDestroyIOProcID(aggregateID, ioProcID);
      AudioHardwareDestroyAggregateDevice(aggregateID);
      AudioHardwareDestroyProcessTap(tapID);
      pthread_mutex_destroy(&state->lock);
      free(state);
      return 1;
    }

	    PrintDiagnostic(@"ready");
	    printf(
        "{\"type\":\"ready\",\"sampleRate\":%.0f,\"channels\":%u}\n",
        state->format.mSampleRate,
        state->format.mChannelsPerFrame);

    NSDate *nextFrame = [NSDate date];
    while (keepRunning) {
      @autoreleasepool {
        if ([nextFrame timeIntervalSinceNow] <= 0) {
          PublishFrame(state);
          nextFrame = [NSDate dateWithTimeIntervalSinceNow:(1.0 / 30.0)];
        }
        [[NSRunLoop currentRunLoop]
            runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
      }
    }

    AudioDeviceStop(aggregateID, ioProcID);
    AudioDeviceDestroyIOProcID(aggregateID, ioProcID);
    AudioHardwareDestroyAggregateDevice(aggregateID);
    AudioHardwareDestroyProcessTap(tapID);
    pthread_mutex_destroy(&state->lock);
    free(state);
  }

  return 0;
}
