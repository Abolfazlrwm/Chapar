/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
package io.github.abolfazlrwm.chapar;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Random;
import okhttp3.OkHttpClient;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class TransferEngineTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();
    private final MockWebServer server = new MockWebServer();
    private final TransferEngine engine = new TransferEngine(new OkHttpClient(), "test");
    private final byte[] source = new byte[TransferEngine.PART + 7];
    private File file;
    private JSONObject job;
    private static final String MESSAGE = "{\"message\":{\"id\":\"m\",\"chatId\":\"chat\",\"clientMsgId\":\"cli_1\"}}";

    @Before public void setup() throws Exception {
        server.start();
        file = folder.newFile();
        new Random(13).nextBytes(source);
        job = new JSONObject().put("origin", server.url("/").toString()).put("chat", "chat")
                .put("key", "cli_1").put("size", source.length).put("up", true)
                .put("mime", "application/octet-stream").put("query", "name=a%20b&kind=file");
    }

    @After public void close() throws IOException {
        server.shutdown();
    }

    @Test public void initialUploadUsesNoProbeAndHashesEachPart() throws Exception {
        Files.write(file.toPath(), source);
        server.enqueue(new MockResponse().setBody("{\"offset\":1048576}"));
        server.enqueue(new MockResponse().setBody(MESSAGE));
        assertEquals("m", engine.run(job, file, false, done -> {}).getString("id"));
        assertEquals(2, server.getRequestCount());
        for (int offset : new int[]{0, TransferEngine.PART}) {
            RecordedRequest request = server.takeRequest();
            assertEquals("POST", request.getMethod());
            assertEquals("Bearer test", request.getHeader("Authorization"));
            assertEquals("/api/chats/chat/transfers/cli_1", request.getRequestUrl().encodedPath());
            assertEquals("a b", request.getRequestUrl().queryParameter("name"));
            assertEquals(Integer.toString(offset), request.getRequestUrl().queryParameter("offset"));
            byte[] part = Arrays.copyOfRange(source, offset, Math.min(offset + TransferEngine.PART, source.length));
            assertArrayEquals(part, request.getBody().readByteArray());
            assertEquals(okio.ByteString.of(part).sha256().hex(), request.getRequestUrl().queryParameter("sha256"));
        }
    }

    @Test public void restartSendsOnlyUnacknowledgedTail() throws Exception {
        Files.write(file.toPath(), source);
        server.enqueue(new MockResponse().setBody("{\"offset\":1048576}"));
        server.enqueue(new MockResponse().setBody(MESSAGE));
        engine.run(job, file, true, done -> {});
        assertEquals("GET", server.takeRequest().getMethod());
        assertEquals(7, server.takeRequest().getBodySize());
    }

    @Test public void lostFinalResponseDoesNotResend() throws Exception {
        Files.write(file.toPath(), source);
        server.enqueue(new MockResponse().setBody(MESSAGE));
        engine.run(job, file, true, done -> {});
        assertEquals(1, server.getRequestCount());
        assertEquals("GET", server.takeRequest().getMethod());
    }

    @Test public void smallAlbumMemberRemainsStaged() throws Exception {
        Files.write(file.toPath(), new byte[12]);
        job.put("album", true).put("size", 12);
        server.enqueue(new MockResponse().setBody("{\"staged\":true,\"offset\":12}"));
        assertTrue(engine.run(job, file, false, done -> {}).getBoolean("staged"));
        assertEquals("/api/chats/chat/transfers/cli_1", server.takeRequest().getRequestUrl().encodedPath());
    }

    @Test public void resumeDownloadFromExactFileLength() throws Exception {
        Files.write(file.toPath(), new byte[]{1, 2});
        job.put("up", false).put("size", 5);
        server.enqueue(new MockResponse().setResponseCode(206).setHeader("Content-Range", "bytes 2-4/5").setBody("abc"));
        engine.run(job, file, false, done -> {});
        assertEquals("bytes=2-", server.takeRequest().getHeader("Range"));
        assertArrayEquals(new byte[]{1, 2, 97, 98, 99}, Files.readAllBytes(file.toPath()));
        engine.run(job, file, false, done -> {});
        assertEquals(1, server.getRequestCount());
    }

    @Test public void rejectMismatchedRangeBeforeAppend() throws Exception {
        Files.write(file.toPath(), new byte[]{1, 2});
        job.put("up", false).put("size", 5);
        server.enqueue(new MockResponse().setResponseCode(206).setHeader("Content-Range", "bytes 0-2/5").setBody("abc"));
        assertThrows(TransferEngine.Rejected.class, () -> engine.run(job, file, false, done -> {}));
        assertEquals(2, file.length());
    }

    @Test public void sessionChangeStopsBeforeNextPart() throws Exception {
        Files.write(file.toPath(), source);
        server.enqueue(new MockResponse().setBody("{\"offset\":1048576}"));
        assertThrows(IOException.class, () -> engine.run(job, file, false, done -> {
            if (done > 0) throw new IOException("Signed out");
        }));
        assertEquals(1, server.getRequestCount());
    }

    @Test public void neverFollowRedirectOrAcceptWrongMessage() throws Exception {
        Files.write(file.toPath(), source);
        server.enqueue(new MockResponse().setResponseCode(302).setHeader("Location", server.url("/other")));
        assertThrows(TransferEngine.Rejected.class, () -> engine.run(job, file, true, done -> {}));
        assertEquals(1, server.getRequestCount());
        server.enqueue(new MockResponse().setBody(MESSAGE.replace("cli_1", "different")));
        assertThrows(TransferEngine.Rejected.class, () -> engine.run(job, file, true, done -> {}));
    }
}
