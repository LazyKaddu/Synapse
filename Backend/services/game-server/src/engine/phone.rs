use crate::engine::grid::SpatialGrid;
use crate::engine::session::OutgoingMessage;
use futures_util::StreamExt;
use std::sync::Arc;
use std::time::Duration;
use synapse_protocol::SocialMessage;
use synapse_storage::RedisPresenceManager;
use tokio::time::sleep;

/// Delivers a serialized `SocialMessage::Phone*` event from Redis pub/sub to
/// the matching local player session(s) in `grid`.
pub fn deliver_phone_message(grid: &SpatialGrid, payload: &str) {
    match serde_json::from_str::<SocialMessage>(payload) {
        Ok(SocialMessage::PhoneRing { target_id, .. }) => {
            if let Some(target_session) = grid.sessions.get(&(target_id as i64)) {
                target_session.send(OutgoingMessage::Text(payload.to_string()));
            }
        }
        Ok(SocialMessage::PhoneAnswer { caller_id, .. }) => {
            if let Some(caller_session) = grid.sessions.get(&(caller_id as i64)) {
                caller_session.send(OutgoingMessage::Text(payload.to_string()));
            }
        }
        Ok(SocialMessage::PhoneHangup { session_id }) => {
            if let Ok(target_id) = session_id.parse::<i64>() {
                if let Some(session) = grid.sessions.get(&target_id) {
                    session.send(OutgoingMessage::Text(payload.to_string()));
                }
            } else {
                for part in session_id.split(['-', ':']) {
                    if let Ok(id) = part.parse::<i64>() {
                        if let Some(session) = grid.sessions.get(&id) {
                            session.send(OutgoingMessage::Text(payload.to_string()));
                        }
                    }
                }
            }
        }
        _ => {}
    }
}

pub async fn run_phone_subscriber(
    presence_manager: RedisPresenceManager,
    current_region: String,
    grid: Arc<SpatialGrid>,
) {
    let client = presence_manager.client();
    let topic = format!("topic:region:{}:calls", current_region);
    let mut backoff = Duration::from_millis(250);

    loop {
        tracing::info!(topic = %topic, "Listening for cross-region phone calls...");

        match client.get_async_pubsub().await {
            Ok(mut pubsub) => {
                if pubsub.subscribe(&topic).await.is_ok() {
                    backoff = Duration::from_millis(250);
                    let mut stream = pubsub.on_message();
                    while let Some(msg) = stream.next().await {
                        let payload: String = match msg.get_payload() {
                            Ok(p) => p,
                            Err(_) => continue,
                        };
                        deliver_phone_message(&grid, &payload);
                    }
                    tracing::warn!(topic = %topic, "Phone pub/sub stream ended; reconnecting");
                }
            }
            Err(err) => {
                tracing::warn!(%err, topic = %topic, "Failed to connect phone pub/sub");
            }
        }

        sleep(backoff).await;
        backoff = (backoff * 2).min(Duration::from_secs(10));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::session::PlayerSession;
    use synapse_spatial::{ChunkCoord, WorldPos};
    use tokio::sync::mpsc;

    fn make_session(id: i64) -> (PlayerSession, mpsc::UnboundedReceiver<OutgoingMessage>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let session = PlayerSession::new(
            id,
            id * 10,
            1,
            format!("Player{}", id),
            WorldPos::new(0.0, 0.0),
            ChunkCoord::new(0, 0),
            tx,
        );
        (session, rx)
    }

    #[test]
    fn test_deliver_phone_ring_answer_and_hangup() {
        let grid = SpatialGrid::new();
        let (p1, mut p1_rx) = make_session(10);
        let (p2, mut p2_rx) = make_session(20);
        grid.insert_player(p1);
        grid.insert_player(p2);

        // PhoneRing delivers to target_id (20)
        let ring_json = serde_json::to_string(&SocialMessage::PhoneRing {
            caller_id: 10,
            target_id: 20,
        })
        .unwrap();
        deliver_phone_message(&grid, &ring_json);
        assert!(p2_rx.try_recv().is_ok());
        assert!(p1_rx.try_recv().is_err());

        // PhoneAnswer delivers to caller_id (10)
        let answer_json = serde_json::to_string(&SocialMessage::PhoneAnswer {
            caller_id: 10,
            target_id: 20,
            accepted: true,
        })
        .unwrap();
        deliver_phone_message(&grid, &answer_json);
        assert!(p1_rx.try_recv().is_ok());
        assert!(p2_rx.try_recv().is_err());

        // PhoneHangup with composite session_id delivers to both 10 and 20
        let hangup_json = serde_json::to_string(&SocialMessage::PhoneHangup {
            session_id: "10-20".to_string(),
        })
        .unwrap();
        deliver_phone_message(&grid, &hangup_json);
        assert!(p1_rx.try_recv().is_ok());
        assert!(p2_rx.try_recv().is_ok());
    }
}
