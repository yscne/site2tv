package tv.site2.shell

import android.content.Context
import android.view.View
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Button
import androidx.tv.material3.Card
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import androidx.tv.material3.darkColorScheme
import coil3.compose.AsyncImage

/** The native start screen: rows of cards from the site, as in any TV app. */
class HomeScreen(context: Context, private val siteColor: Int, private val onOpen: (tv.site2.shell.Card) -> Unit, private val onBrowse: () -> Unit) {
    /** A card, by row and link, because rows can change while the app runs. */
    private data class Spot(val row: Int, val link: String)

    private val rows = mutableStateMapOf<Int, Row>()
    private val pending = HashMap<Int, Row>()
    private var target by mutableStateOf<Spot?>(null)
    private var timesShown by mutableIntStateOf(0)

    /** Once the user has moved around, nothing may shift under their hands any more. */
    private var touched = false

    val view = ComposeView(context).apply {
        visibility = View.GONE
        setContent { MaterialTheme(colorScheme = darkColorScheme(border = Color.White)) { Screen() } }
    }

    val isOpen get() = view.visibility == View.VISIBLE
    val isEmpty get() = rows.isEmpty()

    fun set(index: Int, row: Row) {
        if (touched && isOpen && index in rows) {
            pending[index] = row
            return
        }
        rows[index] = row
        if (!touched) aimAtFirst()
    }

    private fun aimAtFirst() {
        val first = rows.keys.minOrNull() ?: return
        target = Spot(first, rows.getValue(first).cards.first().link)
    }

    fun onKey() {
        touched = true
    }

    fun show() {
        view.visibility = View.VISIBLE
        view.requestFocus()
        val spot = target
        val row = rows[spot?.row]
        if (spot != null && row != null && row.cards.none { it.link == spot.link }) target = Spot(spot.row, row.cards.first().link)
        timesShown++
    }

    fun hide() {
        view.visibility = View.GONE
        rows.putAll(pending)
        pending.clear()
    }

    @OptIn(ExperimentalFoundationApi::class)
    @Composable
    private fun Screen() {
        // Keeps the focused row in the upper half, so its title and the row below stay in sight.
        CompositionLocalProvider(LocalBringIntoViewSpec provides KeepAt(0.28f)) {
            LazyColumn(
                Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(siteColor).copy(alpha = 0.35f), Color.Transparent)), alpha = 1f),
                contentPadding = PaddingValues(top = 27.dp, bottom = 48.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                item(key = "header") { Header() }
                items(rows.keys.sorted(), key = { it }) { index -> CardRow(index, rows.getValue(index)) }
            }
        }
    }

    @Composable
    private fun Header() {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = SIDE),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(stringResource(R.string.app_name), style = MaterialTheme.typography.headlineSmall, color = Color.White)
            Button(onClick = {
                // Coming back, focus belongs on the first card and not on something never opened.
                aimAtFirst()
                onBrowse()
            }) { Text(stringResource(R.string.browse_site)) }
        }
    }

    @OptIn(ExperimentalFoundationApi::class)
    @Composable
    private fun CardRow(index: Int, row: Row) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(row.title, Modifier.padding(horizontal = SIDE), Color.White, style = MaterialTheme.typography.titleMedium)
            CompositionLocalProvider(LocalBringIntoViewSpec provides KeepAt(0.05f)) {
                LazyRow(
                    Modifier.focusRestorer().focusGroup(),
                    // Room for the focused card to grow without being cut off.
                    contentPadding = PaddingValues(horizontal = SIDE, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    items(row.cards, key = { it.link }) { CardItem(index, it) }
                }
            }
        }
    }

    @Composable
    private fun CardItem(row: Int, card: tv.site2.shell.Card) {
        val requester = remember { FocusRequester() }
        val spot = Spot(row, card.link)
        if (target == spot) LaunchedEffect(timesShown) { requester.requestFocus() }
        Column(Modifier.width(188.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Card(
                onClick = {
                    target = spot
                    onOpen(card)
                },
                modifier = Modifier.focusRequester(requester).fillMaxWidth().aspectRatio(16f / 9),
            ) {
                AsyncImage(card.image, contentDescription = card.label, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            Text(
                card.label,
                color = Color.White.copy(alpha = 0.85f),
                style = MaterialTheme.typography.bodySmall,
                minLines = 2,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }

    /** Scrolls so that the focused item starts at a fixed part of the list, the way TV lists move. */
    @OptIn(ExperimentalFoundationApi::class)
    private data class KeepAt(val fraction: Float) : BringIntoViewSpec {
        override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float =
            offset - minOf(containerSize * fraction, maxOf(0f, containerSize - size))
    }

    private companion object {
        /** Clear of the edges that some TVs cut off. */
        val SIDE = 48.dp
    }
}
