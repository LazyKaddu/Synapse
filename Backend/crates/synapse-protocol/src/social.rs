use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FriendDto {
    #[serde(alias = "id")]
    pub user_id: String,
    #[serde(alias = "user_name")]
    pub username: String,
    #[serde(default)]
    pub is_online: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FriendRequestDto {
    #[serde(alias = "request_id")]
    pub id: String,
    pub from_user_id: String,
    pub from_user_name: String,
    pub to_user_id: String,
    #[serde(default = "default_pending_status")]
    pub status: String,
    #[serde(default)]
    pub created_at: String,
}

fn default_pending_status() -> String {
    "pending".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GroupMemberDto {
    pub user_id: String,
    #[serde(alias = "user_name")]
    pub username: String,
    #[serde(default)]
    pub is_owner: bool,
    #[serde(default)]
    pub joined_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GroupDto {
    #[serde(alias = "group_id")]
    pub id: String,
    pub name: String,
    pub owner_id: String,
    #[serde(default)]
    pub members: Vec<GroupMemberDto>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChatMessageDto {
    pub id: String,
    #[serde(default)]
    pub message_type: String,
    pub sender_id: String,
    pub sender_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recipient_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    pub content: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorldPrefabDto {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefab_id: Option<i64>,
    pub account_id: i64,
    pub name: String,
    pub chunk_x: i32,
    pub chunk_y: i32,
    pub world_x: f32,
    pub world_y: f32,
    #[serde(default)]
    pub anchor_z: i16,
    pub payload_base64: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VoiceRoomToken {
    pub room_name: String,
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type")]
pub enum SocialMessage {
    #[serde(rename = "VOICE_JOIN")]
    VoiceJoin { sfu_url: String, token: String },

    #[serde(rename = "VOICE_SYNC_ROOMS")]
    VoiceSyncRooms {
        sfu_url: String,
        publish_room: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        layer_id: Option<u32>,
        rooms: Vec<VoiceRoomToken>,
    },

    #[serde(rename = "VOICE_ROOMS_DELTA")]
    VoiceRoomsDelta {
        publish_room: String,
        join: Vec<VoiceRoomToken>,
        leave: Vec<String>,
    },

    #[serde(rename = "SWITCH_LAYER")]
    SwitchLayer { layer_id: u32 },

    #[serde(rename = "VOICE_SET_TRACKS")]
    VoiceSetTracks { subscribe_to: Vec<String> },

    #[serde(rename = "CHAT_MSG")]
    ChatMessage {
        channel: String,
        sender: String,
        content: String,
    },

    #[serde(rename = "PHONE_RING")]
    PhoneRing { caller_id: u32, target_id: u32 },

    #[serde(rename = "PHONE_ANSWER")]
    PhoneAnswer {
        caller_id: u32,
        target_id: u32,
        accepted: bool,
    },

    #[serde(rename = "PHONE_HANGUP")]
    PhoneHangup { session_id: String },

    #[serde(rename = "SERVER_RESTART")]
    ServerRestart { message: String },

    // Friend actions
    #[serde(rename = "FRIEND_REQUEST_SEND")]
    FriendRequestSend { target_user_id: String },

    #[serde(rename = "FRIEND_REQUEST_RECEIVED")]
    FriendRequestReceived { request: FriendRequestDto },

    #[serde(rename = "FRIEND_REQUEST_ACCEPT")]
    FriendRequestAccept { request_id: String },

    #[serde(rename = "FRIEND_REQUEST_DECLINE")]
    FriendRequestDecline { request_id: String },

    #[serde(rename = "FRIEND_LIST_SYNC")]
    FriendListSync {
        friends: Vec<FriendDto>,
        pending_incoming: Vec<FriendRequestDto>,
        pending_outgoing: Vec<FriendRequestDto>,
    },

    #[serde(rename = "FRIEND_STATUS_UPDATE")]
    FriendStatusUpdate { user_id: String, is_online: bool },

    // Direct messages
    #[serde(rename = "DIRECT_MSG_SEND")]
    DirectMsgSend {
        recipient_id: String,
        content: String,
    },

    #[serde(rename = "DIRECT_MSG_RECEIVED")]
    DirectMsgReceived { message: ChatMessageDto },

    // Group chat
    #[serde(rename = "GROUP_CREATE")]
    GroupCreate {
        name: String,
        initial_members: Vec<String>,
    },

    #[serde(rename = "GROUP_CREATED")]
    GroupCreated { group: GroupDto },

    #[serde(rename = "GROUP_INVITE")]
    GroupInvite {
        group_id: String,
        target_user_id: String,
    },

    #[serde(rename = "GROUP_MEMBER_JOINED")]
    GroupMemberJoined {
        group_id: String,
        member: GroupMemberDto,
    },

    #[serde(rename = "GROUP_MSG_SEND")]
    GroupMsgSend {
        group_id: String,
        content: String,
    },

    #[serde(rename = "GROUP_MSG_RECEIVED")]
    GroupMsgReceived { message: ChatMessageDto },

    #[serde(rename = "GROUP_LIST_SYNC")]
    GroupListSync { groups: Vec<GroupDto> },

    // Chat history
    #[serde(rename = "FETCH_CHAT_HISTORY")]
    FetchChatHistory {
        target_type: String,
        target_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        limit: Option<u32>,
    },

    #[serde(rename = "CHAT_HISTORY_SYNC")]
    ChatHistorySync {
        target_type: String,
        target_id: String,
        messages: Vec<ChatMessageDto>,
    },

    // Character customization & action sync
    CharacterAppearanceUpdate {
        appearance: serde_json::Value,
        #[serde(default)]
        design_code: Option<String>,
    },

    CharacterAppearanceSync {
        character_id: i64,
        appearance: serde_json::Value,
    },

    CharacterDesignSync {
        character_id: i64,
        design_code: String,
    },

    CharacterActionBroadcast {
        character_id: i64,
        action_id: u32,
    },

    // World initialization & persistent placed prefabs
    #[serde(rename = "WORLD_INIT")]
    WorldInit {
        world_seed: u32,
        chunk_size: f32,
        character_id: i64,
        pos_x: f32,
        pos_y: f32,
        appearance: serde_json::Value,
        #[serde(default)]
        design_code: String,
    },

    #[serde(rename = "WORLD_PREFAB_PLACE")]
    WorldPrefabPlace {
        #[serde(default)]
        prefab_id: Option<i64>,
        name: String,
        world_x: f32,
        world_y: f32,
        #[serde(default)]
        anchor_z: i16,
        payload_base64: String,
    },

    #[serde(rename = "WORLD_PREFAB_PLACED")]
    WorldPrefabPlaced { prefab: WorldPrefabDto },

    #[serde(rename = "WORLD_PREFAB_REMOVE")]
    WorldPrefabRemove { id: String },

    #[serde(rename = "WORLD_PREFAB_REMOVED")]
    WorldPrefabRemoved { id: String },

    #[serde(rename = "WORLD_PREFABS_SYNC")]
    WorldPrefabsSync { prefabs: Vec<WorldPrefabDto> },

    // Friend location lookup for teleporter
    #[serde(rename = "FRIEND_LOCATION_REQUEST")]
    FriendLocationRequest { friend_user_id: String },

    #[serde(rename = "FRIEND_LOCATION_RESPONSE")]
    FriendLocationResponse {
        friend_user_id: String,
        is_online: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pos_x: Option<f32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pos_y: Option<f32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        region: Option<String>,
    },
}
